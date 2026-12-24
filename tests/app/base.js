// The browser starts as Silver, our code is mounted, and state survives a restart.
assert.equal(Services.appinfo.name, "Silver");
assert.ok(navigator.userAgent.includes("Silver/"), "user agent names Silver");
assert.ok(window.silver, "startup hook ran");
const t = await openTab(BASE + "/form.html");
gBrowser.selectedTab = t;
await sleep(1500);
// ---restart---
await waitFor(() => gBrowser.tabs.some(t => gBrowser.getBrowserForTab(t).currentURI.spec.endsWith("/form.html")), "tab restored");
