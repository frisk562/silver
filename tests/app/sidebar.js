/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
// built-only
// Task 8: the sidebar. Rows match the tree, drag and drop, unloading, the tab menu, and profiles.
const { SilverProfiles } = imp("core/SilverProfiles.sys.mjs");
const { SilverSuspender } = imp("core/SilverSuspender.sys.mjs");
const { SilverSidebar, dropIndex } = imp("ui/sidebar/SilverSidebar.sys.mjs");

const page = window.silver.ui.page;
const model = window.silver.tabs;
const rowOf = tab => SilverSidebar.elementFor(window, tab);
const isFolder = item => item.nodeType === undefined;
const expectedOrder = pid => {
  const tree = model.tree(pid);
  return [...tree.pinned, ...tree.items.flatMap(i => (isFolder(i) ? i.tabs : [i]))];
};
const domTabs = () => [...page.querySelectorAll(".tile, .row[data-kind='tab']")];
const rowsMatch = pid => {
  const want = expectedOrder(pid);
  const got = domTabs();
  return want.length === got.length && want.every((t, i) => rowOf(t) === got[i]);
};
const headOf = name => [...page.querySelectorAll(".row.folder")].find(n => n.querySelector(".name").textContent === name);
const topIndex = t => model.tree(pid).items.indexOf(t);
const drag = (from, over, fraction = 0.5, across = 0.5) => {
  const r = over.getBoundingClientRect();
  const init = { bubbles: true, cancelable: true, clientX: r.left + r.width * across, clientY: r.top + r.height * fraction };
  const dt = typeof DataTransfer === "function" ? new DataTransfer() : null;
  from.dispatchEvent(new DragEvent("dragstart", { ...init, dataTransfer: dt }));
  over.dispatchEvent(new DragEvent("dragover", { ...init, dataTransfer: dt }));
  over.dispatchEvent(new DragEvent("drop", { ...init, dataTransfer: dt }));
  from.dispatchEvent(new DragEvent("dragend", { ...init, dataTransfer: dt }));
};

// The pure index function.
assert.equal(dropIndex(["x", "y", "z"], "x", "z", true), 2, "after the last item, the dragged one is removed first");
assert.equal(dropIndex(["x", "y", "z"], "z", "x", false), 0, "before the first item");
assert.equal(dropIndex(["x", "y"], "y", "x", true), 1, "after the first item, when the dragged one is after it");
assert.equal(dropIndex(["x"], "q", "nope", false), null, "an unknown target means the end");

const me = SilverProfiles.active(window);
const pid = me?.id ?? "default";
const containerId = me?.containerId ?? 0;
const a = await openTab(BASE + "/form.html?a", containerId);
const b = await openTab(BASE + "/form.html?b", containerId);
const c = await openTab(BASE + "/form.html?c", containerId);
await waitFor(() => rowOf(c) && rowsMatch(pid), "rows match the tree");
assert.ok(rowOf(a).getAttribute("data-kind") === "tab", "a tab row");

// Drop below c: a moves after c.
drag(rowOf(a), rowOf(c), 0.9);
await waitFor(() => topIndex(a) === topIndex(c) + 1, "dropping on the lower half moves a after c");
await waitFor(() => rowsMatch(pid), "rows follow the new order");

// Drop on the middle of a folder: b moves into it.
const folderId = model.createFolder({ profileId: pid, name: "Test folder" });
await waitFor(() => headOf("Test folder"), "folder row");
drag(rowOf(b), headOf("Test folder"), 0.5);
await waitFor(() => model.tree(pid).items.some(i => isFolder(i) && i.id === folderId && i.tabs.includes(b)),
  "dropping on a folder moves the tab into it");
await waitFor(() => rowsMatch(pid), "rows follow the folder");

// Drop on the pinned grid: c is pinned and becomes a tile.
drag(rowOf(c), page.querySelector(".pins"), 0.5);
await waitFor(() => model.tree(pid).pinned.includes(c), "dropping on the pins pins the tab");
await waitFor(() => rowOf(c)?.classList.contains("tile") && rowsMatch(pid), "pinned tab is a tile");

// Unloading: the marker appears, and selecting the tab removes it.
gBrowser.selectedTab = b;
assert.equal((await SilverSuspender.unload(a)).ok, true, "a background tab unloads");
await waitFor(() => rowOf(a).classList.contains("unloaded"), "unloaded marker");
assert.ok(rowOf(a).getAttribute("title").includes("Unloaded"), "tooltip says Unloaded");
gBrowser.selectedTab = a;
await waitFor(() => !rowOf(a).classList.contains("unloaded"), "marker goes once the tab has loaded again");

// The tab menu asks before a forced unload.
const realUnload = SilverSuspender.unload;
const realConfirm = SilverSidebar.confirmUnload;
const calls = [];
const asked = [];
SilverSuspender.unload = async (tab, opts) => {
  calls.push(opts?.force === true);
  return opts?.force ? { ok: true, reason: "" } : { ok: false, reason: "form" };
};
const menuUnload = () => {
  rowOf(b).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  const popup = document.getElementById("mainPopupSet").lastElementChild;
  const item = popup.querySelector('menuitem[label="Unload tab"]');
  item.doCommand();
  popup.hidePopup();
};
try {
  SilverSidebar.confirmUnload = async (win, reason) => {
    asked.push(reason);
    return false;
  };
  menuUnload();
  await waitFor(() => asked.length === 1, "the menu asks when the tab would lose form text");
  assert.equal(asked[0], "form", "the reason is passed on");
  assert.equal(calls.length, 1, "unload was tried once");
  assert.equal(calls[0], false, "no forced unload after cancel");

  SilverSidebar.confirmUnload = async (win, reason) => {
    asked.push(reason);
    return true;
  };
  menuUnload();
  await waitFor(() => calls.length === 3, "forced unload after confirm");
  assert.equal(calls[2], true, "confirm leads to a forced unload");
} finally {
  SilverSuspender.unload = realUnload;
  SilverSidebar.confirmUnload = realConfirm;
}

// Switching profile shows only that profile's rows.
const other = SilverProfiles.create({ name: "Other", icon: "O", color: "#ff0000" });
const o = await openTab(BASE + "/form.html?other", other.containerId);
SilverProfiles.switchTo(window, other.id);
await waitFor(() => rowOf(o) && !rowOf(a) && !rowOf(b) && rowsMatch(other.id),
  "switching profile shows only the other profile's rows");
