// Every way of opening a tab or window must land in the active profile's container.
const { SilverProfiles } = imp("core/SilverProfiles.sys.mjs");
const work = SilverProfiles.create({ name: "Work", icon: "W", color: "#aa3300" });
SilverProfiles.switchTo(window, work.id);
const cid = work.containerId, bad = [];
const check = (name, tab) => { if (tab.userContextId !== cid) bad.push(`${name}: container ${tab.userContextId}`); };
const newTab = async fn => {
  const before = new Set(gBrowser.tabs);
  fn();
  return waitFor(() => [...gBrowser.tabs].find(t => !before.has(t)), "a new tab");
};
check("new tab command", await newTab(() => document.getElementById("cmd_newNavigatorTab").doCommand()));
check("openTrustedLinkIn tab", await newTab(() => openTrustedLinkIn(BASE + "/form.html", "tab")));

const opener = gBrowser.addTab(BASE + "/form.html", { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
await waitFor(() => opener.linkedBrowser.currentURI.spec.endsWith("/form.html"));
const sysP = Services.scriptSecurityManager.getSystemPrincipal();
check("external link", await newTab(() => browserDOMWindow.openURI(
  Services.io.newURI(BASE + "/form.html"), null, Ci.nsIBrowserDOMWindow.OPEN_NEWTAB,
  Ci.nsIBrowserDOMWindow.OPEN_EXTERNAL, sysP)));

const newWindow = async (name, fn) => {
  const before = new Set(Services.wm.getEnumerator("navigator:browser"));
  fn();
  const win = await waitFor(() => [...Services.wm.getEnumerator("navigator:browser")].find(w => !before.has(w) && w.silver), name);
  await waitFor(() => win.gBrowserInit.delayedStartupFinished, name + " started");
  await sleep(500);
  return win;
};
let win = await newWindow("new window", () => OpenBrowserWindow());
for (const t of win.gBrowser.tabs) check("new window", t);
win.close();
win = await newWindow("link in new window", () => openTrustedLinkIn(BASE + "/set?leak=1", "window"));
for (const t of win.gBrowser.tabs) check("link in new window", t);
assert.equal(win.gBrowser.selectedBrowser.currentURI.spec, BASE + "/set?leak=1", "link loaded");
win.close();
win = await newWindow("private window", () => OpenBrowserWindow({ private: true }));
assert.equal(SilverProfiles.active(win), null, "private window has no profile");
for (const t of win.gBrowser.tabs) assert.equal(t.userContextId, 0, "private tab has no container");
win.close();
const stray = Services.cookies.cookies.filter(c => c.host === "127.0.0.1" && c.originAttributes.userContextId !== cid);
if (stray.length) bad.push("cookie set outside the profile");
assert.equal(bad, []);
