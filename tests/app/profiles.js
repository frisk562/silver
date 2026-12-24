// Profiles: first run, containers, tab routing, switching, restart, removal, cookie isolation.
const { SilverProfiles: P } = imp("core/SilverProfiles.sys.mjs");
const sys = Services.scriptSecurityManager.getSystemPrincipal();
const names = () => P.list().map(p => p.name);
const cookies = cid => {
  return Services.cookies.getCookiesFromHost("127.0.0.1", { userContextId: cid }).map(c => c.name);
};
const identities = () => ChromeUtils.importESModule(
  "moz-src:///toolkit/components/contextualidentity/ContextualIdentityService.sys.mjs"
).ContextualIdentityService.getPublicIdentities().map(i => i.userContextId);

// First run: one profile called Personal, active in this window.
assert.equal(names(), ["Personal"], "first run has Personal");
const personal = P.list()[0];
assert.equal(P.active(window)?.id, personal.id, "Personal is active");

const work = P.create({ name: "Work", icon: "W", color: "#2a7ae2" });
const play = P.create({ name: "Play", icon: "P", color: "#e25d2a" });
assert.ok(new Set([personal.containerId, work.containerId, play.containerId]).size === 3,
  "each profile gets its own containerId");
assert.ok(work.containerId !== 0 && play.containerId !== 0, "profiles do not use container 0");

// New tabs without an explicit userContextId land in the active container.
P.switchTo(window, work.id);
assert.equal(P.active(window).id, work.id, "Work is active after switch");
const t1 = gBrowser.addTab("about:blank", { triggeringPrincipal: sys });
assert.equal(t1.userContextId, work.containerId, "addTab without userContextId uses active container");
const t0 = gBrowser.addTab("about:blank", { userContextId: 0, triggeringPrincipal: sys });
assert.equal(t0.userContextId, work.containerId, "no container means the active profile");
gBrowser.removeTab(t0, { animate: false });

// Switching hides the other profile's tabs and shows only its own.
P.switchTo(window, play.id);
assert.ok(gBrowser.selectedTab.userContextId === play.containerId, "Play tab selected");
assert.ok(gBrowser.tabs.some(t => t.userContextId === play.containerId && !t.hidden), "Play tabs visible");
assert.ok(gBrowser.tabs.filter(t => t.userContextId === work.containerId).every(t => t.hidden),
  "Work tabs hidden while Play is active");
P.switchTo(window, work.id);
assert.ok(gBrowser.selectedTab.userContextId === work.containerId, "switching back selects a Work tab");
assert.ok(gBrowser.tabs.filter(t => t.userContextId === play.containerId).every(t => t.hidden),
  "Play tabs hidden while Work is active");

// Cookies stay inside their container, and removing a profile wipes them.
const temp = P.create({ name: "Temp", icon: "T", color: "#2ae27a" });
await openTab(BASE + "/set?sid=temp1", temp.containerId);
assert.ok(cookies(temp.containerId).includes("sid"), "cookie stored in Temp");
assert.ok(!cookies(work.containerId).includes("sid"), "no cookie leak into Work");
assert.ok(!cookies(personal.containerId).includes("sid"), "no cookie leak into Personal");
P.switchTo(window, work.id);
await P.remove(temp.id);
assert.equal(P.get(temp.id), null, "Temp is gone from the list");
assert.equal(cookies(temp.containerId), [], "Temp cookies are wiped");
assert.ok(!identities().includes(temp.containerId), "Temp container is removed");
assert.ok(!gBrowser.tabs.some(t => t.userContextId === temp.containerId), "Temp tabs are closed");

// Set the state that must survive a restart.
P.switchTo(window, work.id);
// ---restart---
// Each part runs in a fresh script, so the helpers are defined again.
const { SilverProfiles: P } = imp("core/SilverProfiles.sys.mjs");
const names = () => P.list().map(p => p.name);
const identities = () => ChromeUtils.importESModule(
  "moz-src:///toolkit/components/contextualidentity/ContextualIdentityService.sys.mjs"
).ContextualIdentityService.getPublicIdentities().map(i => i.userContextId);
assert.equal(names(), ["Personal", "Work", "Play"], "profiles restored after restart");
const workAfter = P.list().find(p => p.name === "Work");
assert.equal(workAfter.color, "#2a7ae2", "Silver color kept after restart");
assert.ok(identities().includes(workAfter.containerId), "Work container still exists");
await waitFor(() => P.active(window)?.id === workAfter.id, "Work is the active profile after restart");
await waitFor(() => ChromeUtils.importESModule(
  "moz-src:///browser/components/sessionstore/SessionStore.sys.mjs"
).SessionStore.getCustomWindowValue(window, "silver-active") === workAfter.id,
"window remembers its profile after restart");

// Removal works until one profile is left, and the last one cannot be removed.
await P.remove(P.list().find(p => p.name === "Work").id);
assert.ok(P.active(window) && P.active(window).name !== "Work", "window moved off a removed profile");
await P.remove(P.list().find(p => p.name === "Play").id);
assert.equal(names(), ["Personal"], "only Personal is left");
await assert.throws(() => P.remove(P.list()[0].id), "the last profile must not be removable");
assert.equal(names(), ["Personal"], "last profile is still there");
