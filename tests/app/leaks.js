// prefs: {"dom.disable_open_during_load": false}
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
// Leaks between profiles: two profiles A and B on the same site must share nothing. Each check that
// expects "nothing" is paired with a positive control that shows the same read finds A's data in A.

// ---- part 1: write, read across profiles, then restart ----
const { SilverProfiles: P } = imp("core/SilverProfiles.sys.mjs");
const { SilverStore } = imp("core/SilverStore.sys.mjs");
const sys = Services.scriptSecurityManager.getSystemPrincipal();
const tokA = "leak-alpha-7431", tokB = "leak-beta-9052";
const page = q => BASE + "/leak.html?" + q;
const waitTitle = (t, prefix) => waitFor(() => {
  const s = t.linkedBrowser.contentTitle ?? "";
  if (s.startsWith("E:")) throw new Error(s);
  return s.startsWith(prefix) ? s : null;
}, "title " + prefix);
const writePage = async (cid, tok) => {
  const t = await openTab(page("write=" + tok), cid);
  assert.equal(await waitTitle(t, "W:"), "W:ok", "write " + tok);
  return t;
};
const readTab = async t => JSON.parse((await waitTitle(t, "R:")).slice(2));
const readIn = async cid => {
  const t = await openTab(page("read=1"), cid);
  const r = await readTab(t);
  gBrowser.removeTab(t, { animate: false });
  return r;
};
const cookieNames = cid => Services.cookies.getCookiesFromHost("127.0.0.1", { userContextId: cid })
  .map(c => c.name + "=" + c.value);

// Prefs that keep passwords and form history out of the browser.
assert.equal(Services.prefs.getBoolPref("signon.rememberSignons", true), false, "password manager is off");
assert.equal(Services.prefs.getBoolPref("browser.formfill.enable", true), false, "form history is off");

const A = P.create({ name: "LeakA", icon: "A", color: "#2a7ae2" });
const B = P.create({ name: "LeakB", icon: "B", color: "#e25d2a" });

// Write in A. Positive control in the same tab: sessionStorage and window.name survive a navigation.
const tA = await writePage(A.containerId, tokA);
tA.linkedBrowser.loadURI(Services.io.newURI(page("read=1")), { triggeringPrincipal: sys });
const sameTab = await readTab(tA);
assert.equal(sameTab.session, tokA, "control: sessionStorage survives in the same tab");
assert.equal(sameTab.name, tokA, "control: window.name survives in the same tab");
gBrowser.removeTab(tA, { animate: false });

// Positive control in a new tab of A: every kind of storage holds A's token.
const readA = await readIn(A.containerId);
assert.ok(readA.cookie?.includes("leak=" + tokA), "control: page cookie in A");
assert.ok(readA.server?.includes(tokA), "control: /set cookie in A");
assert.equal(readA.local, tokA, "control: localStorage in A");
assert.equal(readA.idb, tokA, "control: IndexedDB in A");
assert.equal(readA.cache, tokA, "control: Cache API in A");
assert.equal(readA.sw, BASE + "/", "control: service worker registration in A");
assert.ok(cookieNames(A.containerId).some(c => c.endsWith(tokA)), "control: cookie stored in A's container");

// Read in B: none of A's data may be visible.
const readB = await readIn(B.containerId);
assert.ok(!JSON.stringify(readB).includes(tokA), "B sees nothing of A: " + JSON.stringify(readB));
assert.equal(readB.sw, null, "B has no service worker registration of A");
assert.ok(!cookieNames(B.containerId).some(c => c.includes(tokA)), "no cookie of A in B's container");

// Write in B, then check both directions again.
gBrowser.removeTab(await writePage(B.containerId, tokB), { animate: false });
const readB2 = await readIn(B.containerId);
assert.equal(readB2.local, tokB, "B keeps its localStorage");
assert.equal(readB2.idb, tokB, "B keeps its IndexedDB");
assert.ok(!JSON.stringify(readB2).includes(tokA), "B still sees nothing of A");
const readA2 = await readIn(A.containerId);
assert.ok(!JSON.stringify(readA2).includes(tokB), "A sees nothing of B");

// ---restart---
// Each part runs in a fresh script, so the helpers are defined again.
const { SilverProfiles: P } = imp("core/SilverProfiles.sys.mjs");
const { SilverStore } = imp("core/SilverStore.sys.mjs");
const sys = Services.scriptSecurityManager.getSystemPrincipal();
const tokA = "leak-alpha-7431", tokB = "leak-beta-9052";
const page = q => BASE + "/leak.html?" + q;
const waitTitle = (t, prefix) => waitFor(() => {
  const s = t.linkedBrowser.contentTitle ?? "";
  if (s.startsWith("E:")) throw new Error(s);
  return s.startsWith(prefix) ? s : null;
}, "title " + prefix);
const readTab = async t => JSON.parse((await waitTitle(t, "R:")).slice(2));
const readIn = async cid => {
  const t = await openTab(page("read=1"), cid);
  const r = await readTab(t);
  gBrowser.removeTab(t, { animate: false });
  return r;
};
const cookieNames = cid => Services.cookies.getCookiesFromHost("127.0.0.1", { userContextId: cid })
  .map(c => c.name + "=" + c.value);

// Cookie, localStorage and IndexedDB survive the restart and stay separate.
const A2 = P.list().find(p => p.name === "LeakA");
const B2 = P.list().find(p => p.name === "LeakB");
assert.ok(A2 && B2, "both profiles survive the restart");
const restartA = await readIn(A2.containerId);
assert.ok(restartA.cookie?.includes("leak=" + tokA), "A's cookie survives the restart");
assert.equal(restartA.local, tokA, "A's localStorage survives the restart");
assert.equal(restartA.idb, tokA, "A's IndexedDB survives the restart");
const restartB = await readIn(B2.containerId);
assert.equal(restartB.local, tokB, "B's localStorage survives the restart");
assert.equal(restartB.idb, tokB, "B's IndexedDB survives the restart");
assert.ok(!JSON.stringify(restartB).includes(tokA), "after restart B still sees nothing of A");
assert.ok(!restartA.cookie?.includes(tokB) && restartA.local !== tokB, "after restart A sees nothing of B");

// BroadcastChannel and SharedWorker: a listener in each profile, a sender in A, then a sender in B.
const heard = t => JSON.parse(t.linkedBrowser.contentTitle.slice(2));
const listenA = await openTab(page("listen=1"), A2.containerId);
const listenB = await openTab(page("listen=1"), B2.containerId);
await waitTitle(listenA, "L:");
await waitTitle(listenB, "L:");
assert.equal(await waitTitle(await openTab(page("send=chanA"), A2.containerId), "S:"), "S:ok", "A sends");
await waitFor(() => heard(listenA).bc.includes("chanA") && heard(listenA).sw.includes("chanA"),
  "control: A's listener gets A's broadcast and shared-worker message");
await sleep(500);
assert.ok(!JSON.stringify(heard(listenB)).includes("chanA"), "B hears nothing from A: " + JSON.stringify(heard(listenB)));
assert.equal(await waitTitle(await openTab(page("send=chanB"), B2.containerId), "S:"), "S:ok", "B sends");
await waitFor(() => heard(listenB).bc.includes("chanB") && heard(listenB).sw.includes("chanB"),
  "control: B's listener gets B's messages");
await sleep(500);
assert.ok(!JSON.stringify(heard(listenA)).includes("chanB"), "A hears nothing from B");
for (const t of gBrowser.tabs.filter(t => /[?&](listen|send)=/.test(t.linkedBrowser.currentURI.spec))) {
  gBrowser.removeTab(t, { animate: false });
}

// Tabs opened by a page of A (target=_blank link and window.open) stay in A's container.
P.switchTo(window, A2.id);
for (const [mode, via] of [["link", "via=link"], ["window", "via=window"]]) {
  await openTab(page("open=" + mode), A2.containerId);
  const opened = await waitFor(() => [...gBrowser.tabs].find(t => t.linkedBrowser.currentURI.spec.includes(via)),
    "tab opened by " + mode);
  assert.equal(opened.userContextId, A2.containerId, mode + " tab stays in A");
  const r = await readTab(opened);
  assert.equal(r.local, tokA, mode + " tab reads A's localStorage");
  assert.ok(!JSON.stringify(r).includes(tokB), mode + " tab sees nothing of B");
  gBrowser.removeTab(opened, { animate: false });
}

// "Open in new window" from A keeps the tab in A's container.
const newWindow = async fn => {
  const before = new Set(Services.wm.getEnumerator("navigator:browser"));
  fn();
  const win = await waitFor(() => [...Services.wm.getEnumerator("navigator:browser")]
    .find(w => !before.has(w) && w.gBrowser), "new window");
  await waitFor(() => win.gBrowserInit.delayedStartupFinished, "new window started");
  return win;
};
const nw = await newWindow(() => openTrustedLinkIn(page("read=1&via=newwin"), "window"));
const nwTab = await waitFor(() => [...nw.gBrowser.tabs].find(t => t.linkedBrowser.currentURI.spec.includes("via=newwin")),
  "tab in new window");
assert.equal(nwTab.userContextId, A2.containerId, "link in new window stays in A");
assert.equal((await readTab(nwTab)).local, tokA, "new window tab reads A's localStorage");
nw.close();

// Private windows see neither profile.
const pw = await newWindow(() => OpenBrowserWindow({ private: true }));
assert.equal(P.active(pw), null, "private window has no profile");
const pt = pw.gBrowser.addTab(page("read=1"), { triggeringPrincipal: sys });
assert.equal(pt.userContextId, 0, "private tab has no container");
const rp = await readTab(pt);
assert.ok(!JSON.stringify(rp).includes(tokA) && !JSON.stringify(rp).includes(tokB),
  "private window sees no profile data: " + JSON.stringify(rp));
assert.equal(rp.local, null, "private window has no localStorage");
pw.close();

// Permissions are stored per origin attributes.
const perm = "desktop-notification";
const principalOf = cid => Services.scriptSecurityManager.createContentPrincipal(
  Services.io.newURI(BASE), { userContextId: cid });
const pA = principalOf(A2.containerId), pB = principalOf(B2.containerId);
Services.perms.addFromPrincipal(pA, perm, Services.perms.ALLOW_ACTION);
assert.equal(Services.perms.testPermissionFromPrincipal(pA, perm), Services.perms.ALLOW_ACTION,
  "control: A has the permission");
assert.equal(Services.perms.testPermissionFromPrincipal(pB, perm), Services.perms.UNKNOWN_ACTION,
  "B does not have A's permission");
Services.perms.removeFromPrincipal(pA, perm);

// History and bookmarks live in one SilverStore per profile.
const SA = SilverStore.for(A2.id), SB = SilverStore.for(B2.id);
await SA.addVisit({ url: BASE + "/leak-visit", title: tokA });
await SA.addBookmark({ url: BASE + "/leak-mark", title: tokA });
assert.ok((await SA.searchHistory(tokA)).some(r => r.url === BASE + "/leak-visit"), "control: A finds its visit");
assert.equal((await SA.searchBookmarks(tokA)).length, 1, "control: A finds its bookmark");
assert.equal((await SB.searchHistory(tokA)).length, 0, "B finds no history of A");
assert.equal((await SB.searchBookmarks(tokA)).length, 0, "B finds no bookmark of A");
assert.ok(!JSON.stringify(await SB.recentHistory(500)).includes(tokA), "nothing of A among B's own visits");

// Removing A wipes its cookies, localStorage and IndexedDB, and leaves B's.
P.switchTo(window, B2.id);
const aCid = A2.containerId;
await P.remove(A2.id);
assert.equal(P.get(A2.id), null, "A is gone");
assert.equal(cookieNames(aCid), [], "A's cookies are wiped");
// The old container id still reads the origin's storage, so this shows what is left.
const ghost = await readIn(aCid);
assert.ok(!JSON.stringify(ghost).includes(tokA), "A's storage is wiped: " + JSON.stringify(ghost));
assert.equal(ghost.sw, null, "A's service worker is wiped");
const bAfter = await readIn(B2.containerId);
assert.equal(bAfter.local, tokB, "B's localStorage is kept after A is removed");
assert.equal(bAfter.idb, tokB, "B's IndexedDB is kept after A is removed");
assert.ok(bAfter.cookie?.includes("leak=" + tokB), "B's cookie is kept after A is removed");

note("HTTP cache: run.py's server always returns the same body, so the HTTP cache is not tested here");
note("Firefox's own browsing history is not per container; only SilverStore is checked");
