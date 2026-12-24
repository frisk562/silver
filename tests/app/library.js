// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
// Library: visits recorded into the tab's profile, hash and reload skipped, private windows record nothing,
// history and bookmark panels, and bookmark.add per active profile.
const { SilverProfiles } = imp("core/SilverProfiles.sys.mjs");
const { SilverStore } = imp("core/SilverStore.sys.mjs");
const { SilverKeys } = imp("core/SilverKeys.sys.mjs");
const sys = Services.scriptSecurityManager.getSystemPrincipal();
const a = SilverProfiles.active(window);
const b = SilverProfiles.create({ name: "Library B", icon: "L", color: "#00aa00" });
const A = SilverStore.for(a.id);
const B = SilverStore.for(b.id);
const hits = async (store, part) => (await store.recentHistory(500)).filter(r => r.url.includes(part));
const marks = async (store, part) => (await store.bookmarks()).filter(r => r.url && r.url.includes(part));
const panel = window.silver.ui.overlay.querySelector("#silver-library");
const rowsWith = (text, scope = panel) => [...scope.querySelectorAll(".library-row")].filter(r => r.textContent.includes(text));

// A visit lands in the tab's own profile, once per load.
const ta = await openTab(BASE + "/form.html?lib-a", a.containerId);
await waitFor(async () => (await hits(A, "lib-a")).length === 1, "A records its visit");
assert.equal((await hits(B, "lib-a")).length, 0, "A's visit is not in B");

// A background tab of B records into B.
await openTab(BASE + "/form.html?lib-b", b.containerId);
await waitFor(async () => (await hits(B, "lib-b")).length === 1, "background tab of B records into B");
assert.equal((await hits(A, "lib-b")).length, 0, "B's visit is not in A");

// Hash change and reload add nothing.
ta.linkedBrowser.loadURI(Services.io.newURI(BASE + "/form.html?lib-a#part"), { triggeringPrincipal: sys });
await sleep(1000);
assert.equal((await hits(A, "lib-a"))[0].visits, 1, "hash change adds nothing");
ta.linkedBrowser.reload();
await sleep(1000);
assert.equal((await hits(A, "lib-a"))[0].visits, 1, "reload adds nothing");

// Private windows record nothing.
const priv = window.OpenBrowserWindow({ private: true });
await waitFor(() => priv.gBrowser && priv.silver?.ui, "private window ready");
const tp = priv.gBrowser.addTab(BASE + "/form.html?lib-private", { triggeringPrincipal: sys });
await waitFor(() => !tp.hasAttribute("busy") && tp.linkedBrowser.currentURI.spec.endsWith("lib-private"), "private page loads");
await sleep(500);
assert.equal((await hits(A, "lib-private")).length + (await hits(B, "lib-private")).length, 0, "private window records nothing");
priv.close();

// bookmark.add saves the current page once; a second run just shows the entry.
gBrowser.selectedTab = ta;
await SilverKeys.run(window, "bookmark.add");
await waitFor(async () => (await marks(A, "lib-a")).length === 1, "bookmark.add saves the current page");
await SilverKeys.run(window, "bookmark.add");
assert.equal((await marks(A, "lib-a")).length, 1, "a saved page is not saved twice");
assert.ok(!panel.hidden, "bookmark.add shows the bookmarks panel");
assert.equal(rowsWith("lib-a").length, 1, "bookmarks panel lists the entry");

// Remove with undo in the bookmarks panel.
rowsWith("lib-a")[0].querySelector('[title="Remove"]').click();
await waitFor(async () => (await marks(A, "lib-a")).length === 0, "remove deletes the bookmark");
panel.querySelector(".library-undo button").click();
await waitFor(async () => (await marks(A, "lib-a")).length === 1, "undo restores the bookmark");

// History panel: search, then remove one entry.
await SilverKeys.run(window, "library.history");
const search = panel.querySelector("#silver-library-history .library-search");
assert.ok(!panel.hidden && !panel.querySelector("#silver-library-history").hidden, "history panel is open");
search.value = "lib-a";
search.dispatchEvent(new Event("input"));
await waitFor(() => rowsWith("lib-a", panel.querySelector("#silver-library-history")).length === 1, "history search finds the visit");
rowsWith("lib-a", panel.querySelector("#silver-library-history"))[0].querySelector(".library-icon").click();
await waitFor(async () => (await hits(A, "lib-a")).length === 0, "remove deletes the history entry");

// A javascript: bookmark is refused by the store.
let refused = false;
try {
  await B.addBookmark({ url: "javascript:alert(1)", title: "bad" });
} catch {
  refused = true;
}
assert.ok(refused, "javascript: bookmark cannot be saved");

// bookmark.add uses the active profile: switch to B and save there.
SilverProfiles.switchTo(window, b.id);
await waitFor(() => panel.hidden, "switching profile closes the panel");
const tb2 = await openTab(BASE + "/form.html?lib-bm-b", b.containerId);
gBrowser.selectedTab = tb2;
await SilverKeys.run(window, "bookmark.add");
await waitFor(async () => (await marks(B, "lib-bm-b")).length === 1, "bookmark.add saves into the active profile");
assert.equal((await marks(A, "lib-bm-b")).length, 0, "and not into the other profile");

// A page that changes its address without loading gets its own title, not the previous page's.
{
  const { SilverSuspender } = imp("core/SilverSuspender.sys.mjs");
  const { SilverStore: Store } = imp("core/SilverStore.sys.mjs");
  const { SilverProfiles: Profiles } = imp("core/SilverProfiles.sys.mjs");
  const me = Profiles.active(window);
  const entry = async end => (await Store.for(me.id).recentHistory(100)).find(r => r.url.endsWith(end));
  const spa = gBrowser.addTab(BASE + "/spa.html", { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
  await waitFor(async () => (await entry("/spa.html?second"))?.title === "Second", "late title is saved");
  assert.equal((await entry("/spa.html")).title, "First", "the first page keeps its title");
  assert.equal((await entry("/spa.html?second")).visits, 1, "a title change is not a visit");

  // Loading an unloaded tab again is not a new visit.
  const idle = await openTab(BASE + "/form.html?idle", me.containerId);
  await waitFor(() => entry("?idle"), "visit saved");
  await SilverSuspender.unload(idle, { force: true });
  gBrowser.selectedTab = idle;
  await waitFor(() => !idle.hasAttribute("pending") && !idle.hasAttribute("busy") && idle.linkedPanel, "reloaded");
  await sleep(1000);
  assert.equal((await entry("?idle")).visits, 1, "reloading an unloaded tab is not a visit");
  idle.linkedBrowser.loadURI(Services.io.newURI(BASE + "/form.html?after"), { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
  await waitFor(() => entry("?after"), "the next page in that tab is recorded again");
  gBrowser.removeTab(spa);
}
