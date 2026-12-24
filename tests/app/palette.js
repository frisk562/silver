/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Task 10: SilverSearch ranking, profile isolation, addresses, the palette keyboard and private windows.
const { SilverSearch } = imp("core/SilverSearch.sys.mjs");
const { SilverProfiles } = imp("core/SilverProfiles.sys.mjs");
const { SilverStore } = imp("core/SilverStore.sys.mjs");
const { SilverKeys } = imp("core/SilverKeys.sys.mjs");
const overlay = window.silver.ui.overlay;
const me = SilverProfiles.active(window);
const token = "pqzrank" + Date.now().toString(36);
const GOOGLE = "https://www.google.com/search?q=";
const WEB = ["tab", "bookmark", "history"];
const kindsOf = rows => rows.map(r => r.kind);

// Ranking of all four sources, for the same token.
const myStore = SilverStore.for(me.id);
const tabA = await openTab("data:text/html,<title>" + token + " tab</title>", me.containerId);
await waitFor(() => tabA.label.startsWith(token), "tab title");
const histUrl = BASE + "/hist-" + token + ".html";
await myStore.addVisit({ url: histUrl, title: token + " history", time: Date.now() });
await myStore.addVisit({ url: BASE + "/hist2-" + token + ".html", title: token + " history", time: Date.now() });
await myStore.addVisit({ url: BASE + "/word-" + token + ".html", title: "old " + token, time: Date.now() - 3 * 86400000 });
await myStore.addBookmark({ url: BASE + "/bm-" + token + ".html", title: token + " bookmark" });
await myStore.addBookmark({ url: histUrl, title: token + " duplicate" });

const ranked = await SilverSearch.query(window, token);
assert.ok(ranked.length <= 12, "at most 12 results");
assert.equal(ranked[0].kind, "tab", "tab ranks first");
assert.ok(ranked[0].tab === tabA, "the tab entry carries its tab");
const bmIndex = ranked.findIndex(r => r.kind === "bookmark" && r.title === token + " bookmark");
const hIndex = ranked.findIndex(r => r.kind === "history" && r.title === token + " history");
const wIndex = ranked.findIndex(r => r.kind === "history" && r.title === "old " + token);
assert.ok(bmIndex > 0 && hIndex > bmIndex, "bookmark above history at equal match");
assert.ok(wIndex > hIndex, "prefix match above word match");
assert.equal(ranked.filter(r => r.url === histUrl).length, 1, "duplicate address is dropped");
assert.equal(ranked.find(r => r.url === histUrl).kind, "bookmark", "the bookmark row replaces the history row");
const google = ranked.find(r => r.kind === "google");
assert.equal(google.url, GOOGLE + encodeURIComponent(token), "google entry is encoded");
const commands = await SilverSearch.query(window, "New tab");
assert.ok(commands.some(r => r.kind === "command" && r.id === "palette.open"), "commands match by label");
assert.ok(kindsOf(commands).lastIndexOf("command") > kindsOf(commands).indexOf("google"), "commands below the others");

// A second profile's history, bookmark and tab never show up for this profile.
const other = SilverProfiles.create({ name: "Palette other", icon: "P", color: "#00aa00" });
const otherToken = "qwoth" + Date.now().toString(36);
await SilverStore.for(other.id).addVisit({ url: BASE + "/other-" + otherToken + ".html", title: otherToken + " history", time: Date.now() });
await SilverStore.for(other.id).addBookmark({ url: BASE + "/other-bm-" + otherToken + ".html", title: otherToken + " bookmark" });
const tabO = await openTab("data:text/html,<title>" + otherToken + " tab</title>", other.containerId);
await waitFor(() => tabO.label.startsWith(otherToken), "other tab title");
const mine = await SilverSearch.query(window, otherToken);
assert.equal(mine.filter(r => WEB.includes(r.kind)).length, 0, "other profile's data is hidden");
SilverProfiles.switchTo(window, other.id);
await waitFor(() => SilverProfiles.active(window)?.id === other.id, "switched to other profile");
const theirs = await SilverSearch.query(window, otherToken);
assert.ok(theirs.some(r => r.kind === "tab" && r.tab === tabO), "other profile sees its own tab");
assert.ok(theirs.some(r => r.kind === "bookmark"), "other profile sees its own bookmark");
assert.ok(!theirs.some(r => r.kind === "tab" && r.tab === tabA), "other profile does not see my tabs");
SilverProfiles.switchTo(window, me.id);
await waitFor(() => SilverProfiles.active(window)?.id === me.id, "switched back");

// Addresses and searches.
const jsResults = await SilverSearch.query(window, "javascript:alert(1.5)");
assert.ok(!jsResults.some(r => r.kind === "url"), "javascript: is not an address");
assert.equal(jsResults.find(r => r.kind === "google").url, GOOGLE + encodeURIComponent("javascript:alert(1.5)"), "javascript: is a google search");
for (const text of ["data:text/html,x.y", "file:///etc/hosts.txt"]) {
  const rows = await SilverSearch.query(window, text);
  assert.ok(!rows.some(r => r.kind === "url"), "not an address: " + text);
  assert.ok(rows.some(r => r.kind === "google"), "google entry for " + text);
}
const dotted = await SilverSearch.query(window, "example.com/path");
assert.equal(dotted[0].kind, "url", "host with a dot is an address");
assert.equal(dotted[0].url, "https://example.com/path", "address gets https");
const local = await SilverSearch.query(window, "localhost:8080");
assert.equal(local[0].url, "http://localhost:8080/", "localhost with port is an address");
const empty = await SilverSearch.query(window, "");
assert.ok(empty.every(r => r.kind === "tab"), "empty input shows tabs only");

// Palette: open, type, arrows, Enter, Escape.
const input = () => overlay.querySelector('input[role="combobox"]');
const options = () => [...overlay.querySelectorAll('[role="option"]')];
const kindText = o => o.querySelector(".silver-palette-kind").textContent;
const key = k => input().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
const type = text => {
  input().value = text;
  input().dispatchEvent(new Event("input", { bubbles: true }));
};

SilverKeys.run(window, "palette.open");
await waitFor(() => !overlay.querySelector(".silver-palette-backdrop").hidden, "palette opens");
await waitFor(() => document.activeElement === input(), "input focused");
assert.equal(input().getAttribute("role"), "combobox", "combobox role");
assert.equal(input().value, "", "new tab palette starts empty");

const target = BASE + "/palette-" + token + ".html";
type(target);
await waitFor(() => options().length > 0 && kindText(options()[0]) === "Address", "address is first");
const first = options()[0].id;
key("ArrowDown");
assert.equal(input().getAttribute("aria-activedescendant"), options()[1].id, "ArrowDown moves the selection");
key("ArrowUp");
assert.equal(input().getAttribute("aria-activedescendant"), first, "ArrowUp moves back");
const beforeEnter = gBrowser.tabs.length;
key("Enter");
await waitFor(() => gBrowser.tabs.length === beforeEnter + 1, "Enter opens a new tab");
const opened = gBrowser.selectedTab;
await waitFor(() => opened.linkedBrowser.currentURI.spec === target, "new tab loads the address");
assert.ok(overlay.querySelector(".silver-palette-backdrop").hidden, "palette closes after Enter");

// A tab entry switches to that tab.
gBrowser.selectedTab = tabA;
assert.ok(gBrowser.selectedTab === tabA, "direct selection of tabA works: " + gBrowser.selectedTab.label);
gBrowser.selectedTab = opened;
SilverKeys.run(window, "palette.open");
await waitFor(() => !overlay.querySelector(".silver-palette-backdrop").hidden, "palette reopens");
type(token);
await waitFor(() => options().some(o => kindText(o) === "Tab"), "tab entry shown");
const tabIndex = options().findIndex(o => kindText(o) === "Tab");
for (let i = 0; i < tabIndex; i++) {
  key("ArrowDown");
}
assert.equal(input().getAttribute("aria-activedescendant"), options()[tabIndex].id, "tab option is selected: " + options().map(kindText).join(",") + " idx " + tabIndex);
key("Enter");
assert.ok(gBrowser.selectedTab === tabA, "selected after Enter: " + gBrowser.selectedTab.label + " vs " + tabA.label + " in " + gBrowser.tabs.includes(tabA) + " connected " + tabA.isConnected + " hidden " + tabA.hidden + " palette hidden " + overlay.querySelector(".silver-palette-backdrop").hidden + " uri " + tabA.linkedBrowser.currentURI.spec);
await waitFor(() => gBrowser.selectedTab === tabA, "Enter on a tab entry switches to it");

// Escape closes and returns focus to the page.
SilverKeys.run(window, "palette.open");
await waitFor(() => !overlay.querySelector(".silver-palette-backdrop").hidden, "palette reopens for Escape");
key("Escape");
assert.ok(overlay.querySelector(".silver-palette-backdrop").hidden, "Escape closes the palette");
assert.notEqual(document.activeElement, input(), "focus leaves the palette");

// palette.location: filled with the current address, selected, and Enter loads in the current tab.
const current = gBrowser.selectedTab;
SilverKeys.run(window, "palette.location");
await waitFor(() => !overlay.querySelector(".silver-palette-backdrop").hidden, "location palette opens");
assert.equal(input().value, current.linkedBrowser.currentURI.spec, "filled with the current address");
assert.equal(input().selectionEnd - input().selectionStart, input().value.length, "address is selected");
const locTarget = BASE + "/loc-" + token + ".html";
type(locTarget);
await waitFor(() => options().length > 0 && kindText(options()[0]) === "Address", "location address shown");
const tabCount = gBrowser.tabs.length;
key("Enter");
await waitFor(() => current.linkedBrowser.currentURI.spec === locTarget, "Enter loads in the current tab");
assert.equal(gBrowser.tabs.length, tabCount, "no new tab in location mode");
assert.ok(gBrowser.selectedTab === current, "the current tab stays selected");

// Private windows show no history or bookmarks.
const priv = OpenBrowserWindow({ private: true });
await waitFor(() => priv.silver?.ui?.overlay && priv.document.readyState === "complete", "private window ready");
const privRows = await SilverSearch.query(priv, token);
assert.equal(privRows.filter(r => r.kind === "history" || r.kind === "bookmark").length, 0, "private window shows no history or bookmarks");
assert.ok(!privRows.some(r => r.kind === "tab" && r.tab === tabA), "private window does not show other windows' tabs");
priv.close();
