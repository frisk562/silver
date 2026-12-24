// prefs: {"silver.suspend.profileSeconds": 1}
// built-only
// The window shell, manual unloading, and unloading of profiles that are out of view.
const { SilverProfiles } = imp("core/SilverProfiles.sys.mjs");
const { SilverSuspender } = imp("core/SilverSuspender.sys.mjs");
const ui = window.silver.ui;
assert.ok(ui.sidebar.getBoundingClientRect().width > 100, "sidebar is visible");
assert.ok(ui.sidebar.getBoundingClientRect().height > 200, "sidebar has height");
assert.equal(document.getElementById("sidebar-container").getBoundingClientRect().width, 0, "Firefox's strip is hidden");
assert.equal(document.getElementById("TabsToolbar").getBoundingClientRect().height, 0, "no horizontal tabs");
assert.ok(document.querySelector("#nav-bar .titlebar-buttonbox-container").getBoundingClientRect().width > 0, "window buttons");
for (const [pref, want] of [["permissions.isolateBy.userContext", true], ["signon.rememberSignons", false],
  ["browser.formfill.enable", false], ["places.history.enabled", false], ["privacy.userContext.ui.enabled", false]]) {
  assert.equal(Services.prefs.getDefaultBranch("").getBoolPref(pref), want, pref);
}

const me = SilverProfiles.active(window);
const loaded = t => !!t.linkedPanel && !t.hasAttribute("pending");
const a = await openTab(BASE + "/form.html?a", me.containerId);
const b = await openTab(BASE + "/form.html?b", me.containerId);
gBrowser.selectedTab = b;
window.silver.tabs.setKeepAwake(b, true);
assert.equal(await SilverSuspender.unload(b), { ok: true, reason: "" }, "selected, keep-awake tab unloads by hand");
assert.ok(!b.selected && !loaded(b), "unloaded and no longer selected");
assert.equal((await SilverSuspender.unload(b)).reason, "discarded");
gBrowser.selectedTab = b;
await waitFor(() => loaded(b) && b.linkedBrowser.currentURI.spec.endsWith("?b"), "reloads when selected");

const other = SilverProfiles.create({ name: "Other", icon: "O", color: "#ff0000" });
gBrowser.selectedTab = a;
window.silver.tabs.setKeepAwake(b, true);
SilverProfiles.switchTo(window, other.id);
await waitFor(() => !loaded(a), "hidden profile's tab unloads");
assert.ok(loaded(b), "keep-awake tab stays");
