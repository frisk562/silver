// Sidebar model: order, pins, folders, profiles, keep-awake, restore, batched notifications.
const { SilverTabs } = imp("core/SilverTabs.sys.mjs");
const { SilverProfiles } = imp("core/SilverProfiles.sys.mjs");
const useProfiles = () => { SilverProfiles.forTab = tab => ({ id: tab.userContextId ? "work" : "home" }); };
useProfiles();
const lbl = t => new URL(t.linkedBrowser.currentURI.spec).pathname.slice(1);
const show = (m, pid) => {
  const tr = m.tree(pid);
  const folders = tr.items.filter(it => !it.linkedBrowser);
  const tabs = [...tr.pinned, ...tr.items.flatMap(it => it.linkedBrowser ? [it] : it.tabs)];
  return {
    pinned: tr.pinned.map(lbl),
    items: tr.items.map(it => it.linkedBrowser ? lbl(it) : `[${it.name}]`),
    inside: folders.map(f => f.tabs.map(lbl).join(",")),
    collapsed: folders.map(f => f.collapsed),
    awake: tabs.filter(t => t.hasAttribute("silver-keep-awake")).map(lbl),
  };
};

const m = SilverTabs.for(window);
assert.ok(SilverTabs.for(window) === m, "one model per window");

// New tabs append.
const first = gBrowser.tabs[0];
const a = await openTab(BASE + "/t-a");
const b = await openTab(BASE + "/t-b");
const c = await openTab(BASE + "/t-c");
const w = await openTab(BASE + "/w-x", 1);
gBrowser.removeTab(first);
await waitFor(() => !gBrowser.tabs.includes(first), "first tab closed");
assert.equal(show(m, "home").items, ["t-a", "t-b", "t-c"], "new tabs append");
assert.equal(show(m, "work").items, ["w-x"], "work profile has its own tab");

// Pin and unpin.
m.pin(a, true);
m.pin(c, true);
assert.equal(show(m, "home").pinned, ["t-a", "t-c"], "pin");
assert.equal(show(m, "home").items, ["t-b"], "pinned tabs leave the top level");
m.pin(a, false);
assert.equal(show(m, "home").pinned, ["t-c"], "unpin");
assert.equal(show(m, "home").items, ["t-a", "t-b"], "unpinned tab returns to top level");
assert.ok(!c.hasAttribute("pinned"), "no native pin");

// Folders: create, move in, move out, unpin by moving into a folder.
const f1 = m.createFolder({ profileId: "home", name: "Work", index: 1 });
assert.equal(show(m, "home").items, ["t-a", "[Work]", "t-b"], "folder created at index");
m.move(b, { folderId: f1, index: 0 });
m.move(a, { folderId: f1, index: 0 });
assert.equal(show(m, "home").inside, ["t-a,t-b"], "move into folder");
m.move(a, { folderId: null, index: 1 });
assert.equal(show(m, "home").items, ["[Work]", "t-a"], "move out of folder");
assert.equal(show(m, "home").inside, ["t-b"], "rest stays in folder");
m.move(c, { folderId: f1, index: 0 });
assert.equal(show(m, "home").pinned, [], "moving a pinned tab into a folder unpins it");
assert.equal(show(m, "home").inside, ["t-c,t-b"], "order inside folder");

// Collapse, keep awake, and removing a folder keeps its tabs.
m.updateFolder(f1, { collapsed: true });
m.setKeepAwake(b, true);
assert.equal(show(m, "home").collapsed, [true], "collapsed state");
assert.equal(show(m, "home").awake, ["t-b"], "keep awake");
assert.ok(b.hasAttribute("silver-keep-awake"), "keep-awake attribute set");
const f2 = m.createFolder({ profileId: "home", name: "Temp", index: 2 });
m.move(a, { folderId: f2, index: 0 });
assert.equal(show(m, "home").items, ["[Work]", "[Temp]"], "temp folder holds a");
m.removeFolder(f2);
assert.equal(show(m, "home").items, ["[Work]", "t-a"], "removing a folder keeps its tabs at top level");

// Profiles have separate trees.
m.createFolder({ profileId: "work", name: "Mail" });
m.pin(w, true);
assert.equal(show(m, "work").pinned, ["w-x"], "work pins");
assert.equal(show(m, "work").items, ["[Mail]"], "work folders");
assert.equal(show(m, "home").items, ["[Work]", "t-a"], "home tree unchanged by work");
await assert.throws(() => m.move(w, { folderId: f1 }), "a work tab cannot enter a home folder");

// Several changes in one tick give one notification per profile.
await sleep(300);
const seen = [];
const obs = { observe: (_s, topic, data) => { if (topic === "silver-tabs-changed") seen.push(data); } };
Services.obs.addObserver(obs, "silver-tabs-changed");
m.setKeepAwake(a, true);
m.setKeepAwake(a, false);
m.move(c, { folderId: f1, index: 1 });
m.updateFolder(f1, { name: "Work" });
await sleep(300);
Services.obs.removeObserver(obs, "silver-tabs-changed");
assert.equal(seen, ["home"], "one notification for the batch");

await sleep(1500);
// ---restart---
// Sidebar model: order, pins, folders, profiles, keep-awake, restore, batched notifications.
const { SilverTabs } = imp("core/SilverTabs.sys.mjs");
const { SilverProfiles } = imp("core/SilverProfiles.sys.mjs");
const useProfiles = () => { SilverProfiles.forTab = tab => ({ id: tab.userContextId ? "work" : "home" }); };
useProfiles();
const lbl = t => new URL(t.linkedBrowser.currentURI.spec).pathname.slice(1);
const show = (m, pid) => {
  const tr = m.tree(pid);
  const folders = tr.items.filter(it => !it.linkedBrowser);
  const tabs = [...tr.pinned, ...tr.items.flatMap(it => it.linkedBrowser ? [it] : it.tabs)];
  return {
    pinned: tr.pinned.map(lbl),
    items: tr.items.map(it => it.linkedBrowser ? lbl(it) : `[${it.name}]`),
    inside: folders.map(f => f.tabs.map(lbl).join(",")),
    collapsed: folders.map(f => f.collapsed),
    awake: tabs.filter(t => t.hasAttribute("silver-keep-awake")).map(lbl),
  };
};

await waitFor(() => gBrowser.tabs.length === 4, "4 tabs restored");
for (const t of gBrowser.tabs) {
  gBrowser.selectedTab = t;
  await waitFor(() => /\/(t|w)-/.test(t.linkedBrowser.currentURI.spec), "tab loaded");
}
const m2 = SilverTabs.for(window);
assert.equal(show(m2, "home"), {
  pinned: [],
  items: ["[Work]", "t-a"],
  inside: ["t-b,t-c"],
  collapsed: [true],
  awake: ["t-b"],
}, "home tree survives restart");
assert.equal(show(m2, "work"), {
  pinned: ["w-x"],
  items: ["[Mail]"],
  inside: [""],
  collapsed: [false],
  awake: [],
}, "work tree survives restart");
