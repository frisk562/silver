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

// Reopening a closed tab stays inside the profile, and forgets a removed one.
{
  const { SilverProfileBar } = imp("ui/profiles/SilverProfileBar.sys.mjs");
  window.silver.ui.overlay.querySelector("input[role=combobox]").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  const url = t => t.linkedBrowser.currentURI.spec;
  const gone = await openTab(BASE + "/form.html?mine-closed", me.containerId);
  await sleep(700);
  gBrowser.removeTab(gone, { animate: false });
  const foreign = await openTab(BASE + "/form.html?other-closed", other.containerId);
  await sleep(700);
  gBrowser.removeTab(foreign, { animate: false });
  await sleep(300);
  SilverKeys.run(window, "tab.reopen");
  await waitFor(() => gBrowser.tabs.some(t => url(t).endsWith("?mine-closed")), "this profile's closed tab comes back");
  assert.equal(active(), me.id, "reopening stays in the profile");
  assert.ok(!gBrowser.tabs.some(t => url(t).endsWith("?other-closed")), "another profile's closed tab does not");

  // Removing the FIRST profile must leave private windows alone.
  const priv = window.OpenBrowserWindow({ private: true });
  await waitFor(() => priv.silver?.ui, "private window", 20000);
  const secret = priv.gBrowser.addTab(BASE + "/form.html?private", { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
  const count = priv.gBrowser.tabs.length;
  SilverProfiles.switchTo(window, other.id);
  await SilverProfiles.remove(SilverProfiles.list()[0].id);
  assert.ok(!priv.closed && priv.gBrowser.tabs.includes(secret) && priv.gBrowser.tabs.length === count, "private tabs survive");
  priv.close();
  const { SessionStore } = ChromeUtils.importESModule("moz-src:///browser/components/sessionstore/SessionStore.sys.mjs");
  assert.ok(!JSON.stringify(SessionStore.getClosedTabDataForWindow(window)).includes(`"userContextId":${me.containerId}`), "a removed profile's closed tabs are forgotten");
}
