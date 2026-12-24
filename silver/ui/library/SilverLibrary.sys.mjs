/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** Task 12. Records history; history and bookmark panels. */

import { SilverStore } from "resource://silver/core/SilverStore.sys.mjs";
import { SilverProfiles } from "resource://silver/core/SilverProfiles.sys.mjs";
import { SilverKeys } from "resource://silver/core/SilverKeys.sys.mjs";
import { SilverRecorder } from "resource://silver/core/SilverRecorder.sys.mjs";
import { Platform } from "resource://silver/platform/Platform.sys.mjs";
import { el, addSheet } from "resource://silver/ui/SilverUI.sys.mjs";

const { PrivateBrowsingUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/PrivateBrowsingUtils.sys.mjs"
);

const DAY = 86400000;
const HOUR = 3600000;
const PAGE = 50;
const SEARCH_LIMIT = 200;
const UNDO_MS = 6000;
// Firefox's own bookmark and history commands share one profile-less store, so they are switched off.
const DOM_COMMANDS = ["Browser:AddBookmarkAs", "Browser:BookmarkAllTabs", "Browser:ShowAllBookmarks", "Browser:ShowAllHistory"];

const libraries = new Map(); // window -> panel state, private windows have none

const isPrivate = win => PrivateBrowsingUtils.isWindowPrivate(win);
const sysPrincipal = () => Services.scriptSecurityManager.getSystemPrincipal();

/** @returns {string|null} the address without credentials, or null unless it is http or https */
function safeUrl(text) {
  try {
    const url = new URL(String(text));
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null;
    }
    url.username = "";
    url.password = "";
    return url.href;
  } catch {
    return null;
  }
}

function isNewTabClick(event) {
  return event.button === 0 && (Platform.isMac ? event.metaKey : event.ctrlKey);
}

function openAddress(win, url, newTab) {
  const clean = safeUrl(url);
  if (!clean) {
    return;
  }
  if (newTab) {
    win.gBrowser.addTab(clean, { triggeringPrincipal: sysPrincipal() });
  } else {
    win.gBrowser.selectedBrowser.loadURI(Services.io.newURI(clean), { triggeringPrincipal: sysPrincipal() });
  }
}

function dayStart(time) {
  const d = new Date(time);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function dayLabel(day) {
  if (day === dayStart(Date.now())) {
    return "Today";
  }
  if (day === dayStart(Date.now() - DAY)) {
    return "Yesterday";
  }
  return new Date(day).toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
}

/** Ids of a folder and everything below it. */
function descendantsOf(all, id) {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const b of all) {
      if (b.folderId !== null && out.has(b.folderId) && !out.has(b.id)) {
        out.add(b.id);
        grew = true;
      }
    }
  }
  return out;
}

/** The item and, for folders, everything below it, parents first. */
function subtreeOf(all, id) {
  const root = all.find(b => b.id === id);
  const out = [];
  const visit = node => {
    out.push(node);
    if (node.url === null) {
      for (const child of all.filter(b => b.folderId === node.id)) {
        visit(child);
      }
    }
  };
  if (root) {
    visit(root);
  }
  return out;
}

function buildPanel(win) {
  const doc = win.document;
  const lib = {
    win,
    doc,
    kind: null,
    h: { before: null, done: false, loading: false, token: 0, lastDay: null },
    b: { folderId: null, editing: null, token: 0, undo: null, undoTimer: null, focusId: null },
  };

  const tabHistory = el(doc, "button", {
    type: "button", role: "tab", class: "library-tab", id: "silver-library-tab-history",
    "aria-selected": "false", "aria-controls": "silver-library-history", text: "History",
    onclick: () => show("history"),
  });
  const tabBookmarks = el(doc, "button", {
    type: "button", role: "tab", class: "library-tab", id: "silver-library-tab-bookmarks",
    "aria-selected": "false", "aria-controls": "silver-library-bookmarks", text: "Bookmarks",
    onclick: () => show("bookmarks"),
  });
  const closeButton = el(doc, "button", {
    type: "button", class: "library-icon", "aria-label": "Close library", title: "Close library", text: "×",
    onclick: () => close(),
  });
  const head = el(doc, "div", { class: "library-head" },
    el(doc, "div", { class: "library-tabs", role: "tablist", "aria-label": "Library" }, tabHistory, tabBookmarks),
    closeButton);

  // History view
  lib.hSearch = el(doc, "input", {
    type: "search", class: "library-search", "aria-label": "Search history", placeholder: "Search history",
    oninput: () => debounce(lib, "hTimer", () => renderHistory(lib, true)),
  });
  lib.clearBar = el(doc, "div", { class: "library-clear", hidden: true },
    el(doc, "button", { type: "button", class: "library-text", text: "Last hour",
      onclick: () => clearHistory(lib, { since: Date.now() - HOUR }) }),
    el(doc, "button", { type: "button", class: "library-text", text: "Today",
      onclick: () => clearHistory(lib, { since: dayStart(Date.now()) }) }),
    el(doc, "button", { type: "button", class: "library-text", text: "Everything",
      onclick: () => clearHistory(lib, {}) }));
  const clearToggle = el(doc, "button", {
    type: "button", class: "library-text", text: "Clear history…", "aria-expanded": "false",
    onclick: () => {
      lib.clearBar.hidden = !lib.clearBar.hidden;
      clearToggle.setAttribute("aria-expanded", String(!lib.clearBar.hidden));
    },
  });
  lib.hList = el(doc, "div", { class: "library-list", role: "list", "aria-label": "History",
    onscroll: () => {
      if (lib.hList.scrollTop + lib.hList.clientHeight >= lib.hList.scrollHeight - 200) {
        renderHistory(lib, false);
      }
    } });
  lib.views = {
    history: el(doc, "div", { id: "silver-library-history", class: "library-view", role: "tabpanel",
        "aria-labelledby": "silver-library-tab-history" },
      lib.hSearch, clearToggle, lib.clearBar, lib.hList),
  };

  // Bookmarks view
  lib.bSearch = el(doc, "input", {
    type: "search", class: "library-search", "aria-label": "Search bookmarks", placeholder: "Search bookmarks",
    oninput: () => debounce(lib, "bTimer", () => renderBookmarks(lib)),
  });
  lib.bCrumb = el(doc, "span", { class: "library-crumb", "aria-live": "polite" });
  lib.bUp = el(doc, "button", { type: "button", class: "library-text", "aria-label": "Up one folder", title: "Up one folder",
    text: "Up", onclick: async () => {
      const all = await storeNow(lib)?.bookmarks();
      const current = all?.find(b => b.id === lib.b.folderId);
      lib.b.folderId = current ? current.folderId : null;
      renderBookmarks(lib);
    } });
  lib.newFolderInput = el(doc, "input", { type: "text", class: "library-input", "aria-label": "New folder name",
    placeholder: "Folder name" });
  lib.newFolderBar = el(doc, "form", { class: "library-newfolder", hidden: true,
      onsubmit: e => { e.preventDefault(); createFolder(lib); } },
    lib.newFolderInput,
    el(doc, "button", { type: "submit", class: "library-text", text: "Create" }));
  const newFolder = el(doc, "button", { type: "button", class: "library-text", text: "New folder",
    "aria-expanded": "false", onclick: () => {
      lib.newFolderBar.hidden = !lib.newFolderBar.hidden;
      newFolder.setAttribute("aria-expanded", String(!lib.newFolderBar.hidden));
      if (!lib.newFolderBar.hidden) {
        lib.newFolderInput.focus();
      }
    } });
  lib.bList = el(doc, "div", { class: "library-list", role: "list", "aria-label": "Bookmarks" });
  lib.undoText = el(doc, "span", { class: "library-sub" });
  lib.undoBar = el(doc, "div", { class: "library-undo", role: "status", hidden: true }, lib.undoText,
    el(doc, "button", { type: "button", class: "library-text", text: "Undo", onclick: () => undoRemove(lib) }));
  lib.views.bookmarks = el(doc, "div", { id: "silver-library-bookmarks", class: "library-view", role: "tabpanel",
      "aria-labelledby": "silver-library-tab-bookmarks" },
    lib.bSearch,
    el(doc, "div", { class: "library-nav" }, lib.bUp, lib.bCrumb, newFolder),
    lib.newFolderBar, lib.bList, lib.undoBar);

  lib.tabs = { history: tabHistory, bookmarks: tabBookmarks };
  const body = el(doc, "div", { class: "library-body" }, lib.views.history, lib.views.bookmarks);
  lib.panel = el(doc, "section", {
    id: "silver-library", role: "dialog", "aria-label": "Library", hidden: true,
    onkeydown: e => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    },
  }, head, body);
  win.silver.ui.overlay.append(lib.panel);

  function show(kind) {
    lib.kind = kind;
    for (const k of ["history", "bookmarks"]) {
      const selected = k === kind;
      lib.tabs[k].setAttribute("aria-selected", String(selected));
      lib.views[k].hidden = !selected;
    }
    if (kind === "history") {
      renderHistory(lib, true);
      lib.hSearch.focus();
    } else {
      renderBookmarks(lib);
      lib.bSearch.focus();
    }
  }

  function open(kind) {
    if (!SilverProfiles.active(win)) {
      return;
    }
    lib.panel.hidden = false;
    const r = win.silver.ui.sidebar.getBoundingClientRect();
    lib.panel.style.top = `${Math.round(r.top)}px`;
    lib.panel.style.left = `${Math.round(r.right)}px`;
    show(kind);
  }

  function close() {
    if (lib.panel.hidden) {
      return;
    }
    lib.panel.hidden = true;
    lib.kind = null;
    lib.win.clearTimeout(lib.b.undoTimer);
    lib.b.undo = null;
    lib.undoBar.hidden = true;
    lib.b.editing = null;
  }

  lib.open = open;
  lib.close = close;
  return lib;
}

function debounce(lib, key, fn) {
  lib.win.clearTimeout(lib[key]);
  lib[key] = lib.win.setTimeout(fn, 150);
}

function storeNow(lib) {
  const profile = SilverProfiles.active(lib.win);
  return profile ? SilverStore.for(profile.id) : null;
}

function historyRow(lib, row) {
  const doc = lib.doc;
  const title = row.title || row.url;
  const item = el(doc, "div", { class: "library-row", role: "listitem" },
    el(doc, "button", {
      type: "button", class: "library-link", title: row.url,
      onclick: e => openAddress(lib.win, row.url, isNewTabClick(e)),
      onauxclick: e => {
        if (e.button === 1) {
          e.preventDefault();
          openAddress(lib.win, row.url, true);
        }
      },
    }, el(doc, "span", { class: "library-title", text: title }), el(doc, "span", { class: "library-sub", text: row.url })),
    el(doc, "button", {
      type: "button", class: "library-icon", "aria-label": `Remove ${title} from history`,
      title: "Remove from history", text: "×",
      onclick: async () => {
        await storeNow(lib)?.removeHistory(row.url);
        item.remove();
      },
    }));
  return item;
}

async function renderHistory(lib, reset) {
  const h = lib.h;
  const store = storeNow(lib);
  if (!store) {
    return;
  }
  if (reset) {
    h.token++;
    h.before = null;
    h.done = false;
    h.lastDay = null;
    h.loading = false;
    lib.hList.replaceChildren();
  } else if (h.loading || h.done) {
    return;
  }
  const token = h.token;
  h.loading = true;
  try {
    const query = lib.hSearch.value.trim();
    const rows = query ? await store.searchHistory(query, SEARCH_LIMIT) : await store.recentHistory(PAGE, h.before);
    if (token !== h.token) {
      return;
    }
    h.done = !!query || rows.length < PAGE;
    if (rows.length) {
      h.before = rows[rows.length - 1].lastVisit;
    }
    if (!rows.length && !lib.hList.childElementCount) {
      lib.hList.append(el(lib.doc, "p", { class: "library-empty", text: query ? "No matches." : "No history yet." }));
    }
    for (const row of rows) {
      const day = dayStart(row.lastVisit);
      if (day !== h.lastDay) {
        h.lastDay = day;
        lib.hList.append(el(lib.doc, "h3", { class: "library-day", role: "presentation", text: dayLabel(day) }));
      }
      lib.hList.append(historyRow(lib, row));
    }
  } finally {
    if (token === h.token) {
      h.loading = false;
    }
  }
  // A short list does not scroll, so fill it up.
  if (!h.done && lib.hList.scrollHeight <= lib.hList.clientHeight) {
    renderHistory(lib, false);
  }
}

async function clearHistory(lib, options) {
  const store = storeNow(lib);
  if (!store) {
    return;
  }
  await store.clearHistory(options);
  lib.clearBar.hidden = true;
  renderHistory(lib, true);
}

function bookmarkRow(lib, item, folders) {
  const doc = lib.doc;
  const isFolder = item.url === null;
  const name = item.title || (isFolder ? "Untitled folder" : item.url);
  const row = el(doc, "div", { class: "library-row", role: "listitem", "data-id": String(item.id) },
    el(doc, "button", {
      type: "button", class: "library-link", title: isFolder ? name : item.url,
      onclick: e => {
        if (isFolder) {
          lib.b.folderId = item.id;
          renderBookmarks(lib);
        } else {
          openAddress(lib.win, item.url, isNewTabClick(e));
        }
      },
      onauxclick: e => {
        if (!isFolder && e.button === 1) {
          e.preventDefault();
          openAddress(lib.win, item.url, true);
        }
      },
    }, el(doc, "span", { class: "library-title", text: name }),
      el(doc, "span", { class: "library-sub", text: isFolder ? "Folder" : item.url })),
    el(doc, "button", { type: "button", class: "library-text", "aria-label": `Edit ${name}`, title: "Edit",
      text: "Edit", onclick: () => { lib.b.editing = item.id; renderBookmarks(lib); } }),
    el(doc, "button", { type: "button", class: "library-text", "aria-label": `Remove ${name}`, title: "Remove",
      text: "Remove", onclick: () => removeBookmark(lib, item) }));
  return row;
}

function editForm(lib, item, all, folders) {
  const doc = lib.doc;
  const isFolder = item.url === null;
  const blocked = descendantsOf(all, item.id);
  const title = el(doc, "input", { type: "text", class: "library-input", "aria-label": "Title", placeholder: "Title",
    value: item.title });
  const address = isFolder ? null : el(doc, "input", { type: "url", class: "library-input", "aria-label": "Address",
    placeholder: "https://", value: item.url });
  const select = el(doc, "select", { class: "library-input", "aria-label": "Folder" },
    el(doc, "option", { value: "", text: "All bookmarks" }),
    ...folders.filter(f => !blocked.has(f.id)).map(f => el(doc, "option", { value: String(f.id), text: f.title || "Untitled folder" })));
  select.value = item.folderId === null ? "" : String(item.folderId);
  const error = el(doc, "p", { class: "library-error", role: "alert" });
  const form = el(doc, "form", { class: "library-edit", "data-id": String(item.id),
    onsubmit: async e => {
      e.preventDefault();
      const store = storeNow(lib);
      if (!store) {
        return;
      }
      const changes = { title: title.value.trim(), folderId: select.value === "" ? null : Number(select.value) };
      if (address) {
        const clean = safeUrl(address.value.trim());
        if (!clean) {
          error.textContent = "Only http and https addresses can be saved.";
          return;
        }
        changes.url = clean;
      }
      try {
        await store.updateBookmark(item.id, changes);
        lib.b.editing = null;
        renderBookmarks(lib);
      } catch (err) {
        error.textContent = err.message;
      }
    } },
    title, address, select, error,
    el(doc, "div", { class: "library-actions" },
      el(doc, "button", { type: "button", class: "library-text", text: "Cancel",
        onclick: () => { lib.b.editing = null; renderBookmarks(lib); } }),
      el(doc, "button", { type: "submit", class: "library-text", text: "Save" })));
  return form;
}

async function renderBookmarks(lib) {
  const b = lib.b;
  const store = storeNow(lib);
  if (!store) {
    return;
  }
  const token = ++b.token;
  const all = await store.bookmarks();
  const query = lib.bSearch.value.trim();
  const items = query ? await store.searchBookmarks(query, SEARCH_LIMIT) : null;
  if (token !== b.token) {
    return;
  }
  const folders = all.filter(x => x.url === null);
  if (b.folderId !== null && !folders.some(f => f.id === b.folderId)) {
    b.folderId = null;
  }
  const shown = items ?? all.filter(x => x.folderId === b.folderId);
  const current = folders.find(f => f.id === b.folderId);
  lib.bCrumb.textContent = query ? "Search results" : (current ? current.title || "Untitled folder" : "All bookmarks");
  lib.bUp.disabled = !!query || b.folderId === null;
  lib.bList.replaceChildren();
  if (!shown.length) {
    lib.bList.append(el(lib.doc, "p", { class: "library-empty", text: query ? "No matches." : "Nothing here yet." }));
  }
  for (const item of shown) {
    lib.bList.append(b.editing === item.id ? editForm(lib, item, all, folders) : bookmarkRow(lib, item, folders));
  }
  if (b.focusId !== null) {
    const row = lib.bList.querySelector(`[data-id="${b.focusId}"]`);
    b.focusId = null;
    if (row) {
      row.scrollIntoView({ block: "nearest" });
      row.querySelector("button").focus();
    }
  }
}

async function createFolder(lib) {
  const store = storeNow(lib);
  if (!store) {
    return;
  }
  const title = lib.newFolderInput.value.trim() || "New folder";
  try {
    await store.addBookmark({ url: null, title, folderId: lib.b.folderId });
  } catch (e) {
    console.error("Silver: could not create folder", e);
  }
  lib.newFolderInput.value = "";
  lib.newFolderBar.hidden = true;
  renderBookmarks(lib);
}

async function removeBookmark(lib, item) {
  const store = storeNow(lib);
  if (!store) {
    return;
  }
  const list = subtreeOf(await store.bookmarks(), item.id);
  await store.removeBookmark(item.id);
  if (store !== storeNow(lib) || lib.panel.hidden) {
    return; // the profile was switched meanwhile
  }
  const b = lib.b;
  b.undo = { store, list };
  lib.undoText.textContent = `Removed ${item.title || item.url || "folder"}.`;
  lib.undoBar.hidden = false;
  lib.win.clearTimeout(b.undoTimer);
  b.undoTimer = lib.win.setTimeout(() => {
    b.undo = null;
    lib.undoBar.hidden = true;
  }, UNDO_MS);
  renderBookmarks(lib);
}

async function undoRemove(lib) {
  if (!lib.b.undo) {
    return;
  }
  const { store, list } = lib.b.undo; // always back into the store it came from
  lib.win.clearTimeout(lib.b.undoTimer);
  lib.b.undo = null;
  lib.undoBar.hidden = true;
  const map = new Map();
  try {
    // Parents come first, so each item's new folder is already known.
    for (const item of list) {
      const folderId = item.folderId === null ? null : (map.get(item.folderId) ?? item.folderId);
      map.set(item.id, await store.addBookmark({ url: item.url, title: item.title, folderId }));
    }
  } catch (e) {
    console.error("Silver: could not restore bookmark", e);
  }
  renderBookmarks(lib);
}

/** bookmark.add: saves the current page, or shows the entry when it is saved already. */
async function addCurrentPage(win) {
  const lib = libraries.get(win);
  const profile = SilverProfiles.active(win);
  if (!lib || !profile) {
    return;
  }
  const url = safeUrl(win.gBrowser.selectedBrowser.currentURI.spec);
  if (!url) {
    return;
  }
  const store = SilverStore.for(profile.id);
  const existing = (await store.bookmarks()).find(b => b.url === url);
  if (existing) {
    lib.b.folderId = existing.folderId;
    lib.b.focusId = existing.id;
  } else {
    const id = await store.addBookmark({ url, title: win.gBrowser.selectedBrowser.contentTitle ?? "" });
    lib.b.folderId = null;
    lib.b.focusId = id;
  }
  lib.open("bookmarks");
}

function toggle(win, kind) {
  const lib = libraries.get(win);
  if (!lib) {
    return;
  }
  if (!lib.panel.hidden && lib.kind === kind) {
    lib.close();
  } else {
    lib.open(kind);
  }
}

SilverKeys.register({ id: "library.history", label: "History", default: "Accel+Y", run: win => toggle(win, "history") });
SilverKeys.register({ id: "library.bookmarks", label: "Bookmarks", default: "Accel+Shift+O", run: win => toggle(win, "bookmarks") });
SilverKeys.register({ id: "bookmark.add", label: "Bookmark this page", default: "Accel+D", run: win => addCurrentPage(win) });

export const SilverLibrary = {
  init(win) {
    for (const id of DOM_COMMANDS) {
      win.document.getElementById(id)?.setAttribute("disabled", "true");
    }
    addSheet(win, "ui/library/library.css");
    // The recorder does nothing for private windows.
    SilverRecorder.init(win);
    if (isPrivate(win)) {
      return;
    }
    const lib = buildPanel(win);
    libraries.set(win, lib);
    const observer = {
      observe(subject) {
        if (subject === win) {
          lib.close();
        }
      },
    };
    Services.obs.addObserver(observer, "silver-profile-changed");
    win.addEventListener("unload", () => {
      Services.obs.removeObserver(observer, "silver-profile-changed");
      lib.win.clearTimeout(lib.b.undoTimer);
      libraries.delete(win);
    }, { once: true });
  },
};
