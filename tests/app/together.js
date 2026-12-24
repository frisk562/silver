// built-only
// The modules together: things that only go wrong once they share a window.
const { SilverProfiles } = imp("core/SilverProfiles.sys.mjs");
const { SilverSidebar } = imp("ui/sidebar/SilverSidebar.sys.mjs");
const { SilverKeys } = imp("core/SilverKeys.sys.mjs");
const { sidebarTabs } = imp("ui/keys/SilverKeysUI.sys.mjs");
const me = SilverProfiles.active(window);
const other = SilverProfiles.create({ name: "Other", icon: "O", color: "#ff0000" });
const mine = await openTab(BASE + "/icon.html", me.containerId);
const theirs = await openTab(BASE + "/form.html?theirs", other.containerId);
const active = () => SilverProfiles.active(window).id;

// Shortcuts stay inside the profile.
SilverProfiles.switchTo(window, other.id);
assert.ok(!sidebarTabs(window).includes(mine), "tab shortcuts never see another profile's tabs");
for (const id of ["tab.1", "tab.last", "tab.next", "tab.next", "tab.previous"]) {
  SilverKeys.run(window, id);
  assert.equal(active(), other.id, id + " stays in the profile");
}

// Closing a profile's last tab stays in that profile and keeps the window.
for (const tab of sidebarTabs(window)) {
  gBrowser.removeTab(tab, { animate: false });
}
await sleep(500);
assert.equal(active(), other.id, "closing the last tab does not switch profile");
assert.equal(gBrowser.selectedTab.userContextId, other.containerId, "an empty tab of the same profile is left");
assert.ok(gBrowser.tabs.includes(mine), "the other profile's tabs are untouched");
SilverKeys.run(window, "tab.close");
await sleep(500);
assert.equal(active(), other.id, "closing the empty tab stays too");

// The site's icon is shown, and never fetched by the sidebar itself.
SilverProfiles.switchTo(window, me.id);
await waitFor(() => SilverSidebar.elementFor(window, mine)?.querySelector(".favicon")?.getAttribute("src"), "site icon is shown");
assert.ok(!/^https?:/.test(SilverSidebar.elementFor(window, mine).querySelector(".favicon").getAttribute("src")), "icon is not a web address");

// "New tab" in the sidebar opens the palette.
window.silver.ui.page.querySelector(".row.new").click();
assert.ok(!window.silver.ui.overlay.querySelector(".silver-palette-backdrop").hidden, "New tab opens the palette");

// No Firefox key is left for a command we replaced.
await document.l10n.ready; await sleep(200);
const left = [...document.querySelectorAll("#mainKeyset key")].filter(k => (k.hasAttribute("key") || k.hasAttribute("keycode")) && ["cmd_close", "cmd_print", "Browser:OpenLocation",
  "Browser:AddBookmarkAs", "Browser:ShowAllBookmarks", "Browser:ShowAllHistory", "cmd_newNavigatorTabNoEvent"].includes(k.getAttribute("command")));
assert.equal(left.map(k => k.id), [], "replaced Firefox shortcuts are gone");
const ids = SilverKeys.list().filter(c => c.keys).map(c => c.keys);
assert.equal(ids.filter((k, i) => ids.indexOf(k) !== i), [], "no two commands share a default shortcut");
