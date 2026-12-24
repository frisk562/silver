/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Store: per-profile isolation, literal search, folders, clearHistory, persistence and destroy.
const { SilverStore } = imp("core/SilverStore.sys.mjs");
const A = SilverStore.for("alpha");
const B = SilverStore.for("beta");
assert.ok(SilverStore.for("alpha") === A, "same store object per profile");
await assert.throws(() => SilverStore.for("../evil"), "bad profile id rejected");

await A.addVisit({ url: "https://example.com/a", title: "Example A", time: 2000 });
await A.addVisit({ url: "https://example.com/a", title: "", time: 2500 });
await A.addVisit({ url: "https://secret.test/", title: "Secret", time: 3000 });
await A.addVisit({ url: "https://pct.test/", title: "Sale 100% off", time: 4000 });
await A.addVisit({ url: "https://pct2.test/", title: "Sale 1000 off", time: 4000 });
await A.addVisit({ url: "javascript:alert(1)", title: "js", time: 5000 });
await A.addVisit({ url: "about:blank", title: "about", time: 5000 });
await B.addVisit({ url: "https://beta.test/", title: "Beta only", time: 1000 });

let rowsA = await A.recentHistory(50);
assert.equal(rowsA.map(r => r.url).sort(), ["https://example.com/a", "https://pct.test/", "https://pct2.test/", "https://secret.test/"], "A history");
assert.equal(rowsA.find(r => r.url === "https://example.com/a").visits, 2, "visit count adds up");
assert.equal(rowsA.find(r => r.url === "https://example.com/a").title, "Example A", "empty title does not overwrite");
let rowsB = await B.recentHistory(50);
assert.equal(rowsB.map(r => r.url), ["https://beta.test/"], "B sees only its own history");
assert.equal((await A.searchHistory("beta", 10)).length, 0, "A cannot find B history");

assert.equal((await A.searchHistory("100%", 10)).map(r => r.url), ["https://pct.test/"], "% is literal");
assert.equal((await A.searchHistory("example a", 10)).map(r => r.url), ["https://example.com/a"], "every word must match");

const folder = await A.addBookmark({ url: null, title: "Work", folderId: null });
const docs = await A.addBookmark({ url: "https://docs.test/", title: "Docs", folderId: folder });
const sub = await A.addBookmark({ url: null, title: "Sub", folderId: folder });
const deep = await A.addBookmark({ url: "https://deep.test/", title: "Deep", folderId: sub });
await assert.throws(() => A.updateBookmark(folder, { folderId: sub }), "folder moved into its descendant");
await assert.throws(() => A.updateBookmark(folder, { folderId: folder }), "folder moved into itself");
assert.equal((await B.bookmarks()).length, 0, "B has no bookmarks");
assert.equal((await A.searchBookmarks("deep", 10)).map(b => b.id), [deep], "bookmark search skips folders");

// ---restart---
const { SilverStore } = imp("core/SilverStore.sys.mjs");
const A2 = SilverStore.for("alpha");
const B2 = SilverStore.for("beta");
const rows = await A2.recentHistory(50);
assert.equal(rows.find(r => r.url === "https://example.com/a").visits, 2, "visits survive restart");
assert.equal((await B2.recentHistory(50)).length, 1, "B history survives restart");
const marks = await A2.bookmarks();
const docsMark = marks.find(b => b.title === "Docs");
assert.ok(docsMark && docsMark.folderId !== null, "bookmark survives restart in its folder");
const folderMark = marks.find(b => b.title === "Work");
assert.equal(folderMark.url, null, "folder has null url");

// Folder delete removes children.
await A2.removeBookmark(folderMark.id);
const after = await A2.bookmarks();
assert.equal(after.length, 0, "folder delete removes children");

// clearHistory({since}) keeps older rows and leaves bookmarks alone.
await A2.addBookmark({ url: "https://keep.test/", title: "Keep", folderId: null });
await A2.clearHistory({ since: 3500 });
assert.equal((await A2.recentHistory(50)).map(r => r.url).sort(), ["https://example.com/a", "https://secret.test/"], "clearHistory since keeps older rows");
assert.equal((await A2.bookmarks()).length, 1, "clearHistory keeps bookmarks");

const path = PathUtils.join(PathUtils.profileDir, "silver", "store-beta.sqlite");
assert.ok(await IOUtils.exists(path), "beta file exists before destroy");
await SilverStore.destroy("beta");
for (const p of [path, path + "-wal", path + "-shm"]) {
  assert.ok(!(await IOUtils.exists(p)), "destroy removed " + p);
}
assert.equal((await SilverStore.for("beta").recentHistory(50)).length, 0, "destroyed profile starts empty");
await SilverStore.destroy("alpha");
