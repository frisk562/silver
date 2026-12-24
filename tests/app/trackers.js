// prefs: {"remote.prefs.recommended": false}
// built-only
// Known trackers are blocked in normal windows. Uses Gecko's built-in test entry, so no real tracker is contacted.
assert.ok(Services.prefs.getBoolPref("privacy.trackingprotection.enabled"), "on by default");
const HOST = "tracker.silver.test";
Services.prefs.setCharPref("urlclassifier.trackingTable.testEntries", HOST);
const tab = await openTab(BASE + "/form.html");
gBrowser.selectedTab = tab;
const blocked = new Promise(resolve => {
  const listener = {
    onContentBlockingEvent(_progress, _request, event) {
      if (event & Ci.nsIWebProgressListener.STATE_BLOCKED_TRACKING_CONTENT) {
        gBrowser.removeProgressListener(listener);
        resolve(true);
      }
    },
  };
  gBrowser.addProgressListener(listener);
  sleep(10000).then(() => resolve(false));
});
gBrowser.selectedBrowser.loadURI(Services.io.newURI(BASE + "/tracker.html"), {
  triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
});
assert.ok(await blocked, "tracker request was blocked");
