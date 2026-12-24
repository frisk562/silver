/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Sidebar model on top of gBrowser: pins, folders and order, per profile.
 * Tab state is saved with SessionStore.setCustomTabValue(tab, "silver", json),
 * folders with SessionStore.setCustomWindowValue(win, "silver-folders", json).
 * Dispatches "silver-tabs-changed" on Services.obs (subject = window, data = profileId).
 */

import { SilverProfiles } from "./SilverProfiles.sys.mjs";

const { SessionStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/sessionstore/SessionStore.sys.mjs"
);

const TOPIC = "silver-tabs-changed";
const TAB_KEY = "silver";
const FOLDER_KEY = "silver-folders";
const KEEP_AWAKE = "silver-keep-awake";
const REDRAW_ATTRS = new Set(["label", "image", "busy", "soundplaying", "muted", "pending"]);

const byPos = (a, b) => {
  const x = a.pos ?? Infinity, y = b.pos ?? Infinity;
  return x === y ? 0 : x < y ? -1 : 1;
};
const profileOf = tab => SilverProfiles.forTab(tab)?.id ?? "default";
const newId = () => crypto.randomUUID();

/** Reads folders saved on a window. Malformed entries are dropped. */
function loadFolders(win) {
  let list;
  try {
    list = JSON.parse(SessionStore.getCustomWindowValue(win, FOLDER_KEY) || "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const folders = [];
  for (const f of list) {
    if (!f || typeof f.id !== "string" || typeof f.profileId !== "string" || seen.has(f.id)) continue;
    seen.add(f.id);
    folders.push({
      id: f.id,
      profileId: f.profileId,
      name: typeof f.name === "string" ? f.name : "Folder",
      collapsed: f.collapsed === true,
      position: Number.isFinite(f.position) ? f.position : null,
    });
  }
  return folders;
}

class TabModel {
  #win;
  #tabContainer;
  #folders = [];
  #cache = new WeakMap(); // tab -> {pinned, folderId, position, keepAwake}; entries die with the tab
  #pending = new Set();
  #timer = false;
  #handlers = null;
  // False while the window restores its session: saved data is incomplete until SSWindowRestored.
  #ready = false;
  // Tabs whose saved state was loaded (restored, or created while ready). Only these are written.
  #known = new WeakSet();

  constructor(win) {
    this.#win = win;
    this.#tabContainer = win.gBrowser.tabContainer;
    this.#folders = loadFolders(win);
    this.#ready = SessionStore.getWindowState(win)?.windows?.[0]?.busy !== true;
    for (const tab of win.gBrowser.tabs) this.#apply(tab);
    this.#handlers = {
      TabOpen: e => this.#opened(e.target),
      TabClose: e => this.#closed(e.target),
      SSTabRestoring: e => this.#restored(e.target),
      TabAttrModified: e => {
        if (e.detail?.changed?.some(a => REDRAW_ATTRS.has(a))) this.#changed(profileOf(e.target));
      },
    };
    for (const [type, fn] of Object.entries(this.#handlers)) this.#tabContainer.addEventListener(type, fn);
    this.#win.addEventListener("SSWindowRestored", this.#onWindowRestored);
    this.#win.addEventListener("unload", this.#onUnload, { once: true });
  }

  #onWindowRestored = () => this.#reloadAll();

  #onUnload = () => {
    for (const [type, fn] of Object.entries(this.#handlers)) this.#tabContainer.removeEventListener(type, fn);
    this.#win.removeEventListener("SSWindowRestored", this.#onWindowRestored);
    this.#pending.clear();
    this.#timer = false;
  };

  // ---- storage ----

  #data(tab) {
    let d = this.#cache.get(tab);
    if (!d) {
      let raw = null;
      try {
        raw = JSON.parse(SessionStore.getCustomTabValue(tab, TAB_KEY) || "null");
      } catch {}
      const o = raw && typeof raw === "object" ? raw : {};
      d = {
        pinned: o.pinned === true,
        folderId: typeof o.folderId === "string" ? o.folderId : null,
        position: Number.isFinite(o.position) ? o.position : null,
        keepAwake: o.keepAwake === true,
      };
      this.#cache.set(tab, d);
    }
    return d;
  }

  #apply(tab) {
    tab.toggleAttribute(KEEP_AWAKE, this.#data(tab).keepAwake);
  }

  #save(tab) {
    SessionStore.setCustomTabValue(tab, TAB_KEY, JSON.stringify(this.#data(tab)));
  }

  #saveFolders() {
    SessionStore.setCustomWindowValue(this.#win, FOLDER_KEY, JSON.stringify(this.#folders));
  }

  // ---- lists ----

  #tabsOf(pid) {
    return this.#win.gBrowser.tabs.filter(
      t => !t.closing && profileOf(t) === pid
    );
  }

  /** A tab's folder id, or null when it is pinned, top level, or points at a missing folder. */
  #folderOf(tab) {
    const d = this.#data(tab);
    return !d.pinned && this.#folders.some(f => f.id === d.folderId) ? d.folderId : null;
  }

  /** Sorted list for one target: {pinned:true}, {folderId: id}, or {folderId:null} (top level). */
  #itemsFor(pid, target) {
    const tabs = this.#tabsOf(pid);
    const tabItem = tab => ({ tab, pos: this.#data(tab).position });
    if (target.pinned) {
      return tabs.filter(t => this.#data(t).pinned).map(tabItem).sort(byPos);
    }
    if (target.folderId) {
      return tabs.filter(t => this.#folderOf(t) === target.folderId).map(tabItem).sort(byPos);
    }
    const items = tabs.filter(t => !this.#data(t).pinned && !this.#folderOf(t)).map(tabItem);
    for (const folder of this.#folders) {
      if (folder.profileId === pid) items.push({ folder, pos: folder.position });
    }
    return items.sort(byPos);
  }

  /** Writes 0..n-1 into the list in the given order. */
  #setOrder(items) {
    items.forEach((it, i) => {
      if (it.folder) it.folder.position = i;
      else this.#data(it.tab).position = i;
    });
  }

  /** Puts a tab or folder into a target list at an index (end if null), setting tab state. */
  #place(pid, target, w, index) {
    if (w.tab) {
      this.#known.add(w.tab);
      const d = this.#data(w.tab);
      d.pinned = target.pinned === true;
      d.folderId = target.pinned || !target.folderId ? null : target.folderId;
    }
    const key = it => it.tab ?? it.folder;
    const items = this.#itemsFor(pid, target).filter(it => key(it) !== key(w));
    const at = index == null ? items.length : Math.min(Math.max(0, index), items.length);
    items.splice(at, 0, w);
    this.#setOrder(items);
  }

  /** Renumbers every list of a profile, saves, and schedules one notification. */
  #commit(pid) {
    if (!this.#ready) return;
    const folderTargets = this.#folders.filter(f => f.profileId === pid).map(f => ({ folderId: f.id }));
    for (const target of [{ pinned: true }, { folderId: null }, ...folderTargets]) {
      this.#setOrder(this.#itemsFor(pid, target));
    }
    for (const tab of this.#tabsOf(pid)) {
      // Tabs whose state is not loaded yet must not be overwritten with defaults.
      if (this.#known.has(tab) && !tab.hasAttribute("pending")) this.#save(tab);
    }
    this.#saveFolders();
    this.#changed(pid);
  }

  #changed(pid) {
    this.#pending.add(pid);
    if (this.#timer) return;
    this.#timer = true;
    this.#win.setTimeout(() => {
      this.#timer = false;
      const pids = [...this.#pending];
      this.#pending.clear();
      for (const p of pids) Services.obs.notifyObservers(this.#win, TOPIC, p);
    }, 0);
  }

  // ---- events ----

  // TabOpen also fires for tabs that are about to restore; their saved state is not loaded yet.
  #opened(tab) {
    const pid = profileOf(tab);
    const d = this.#data(tab);
    const opener = tab.openerTab;
    if (d.position == null && opener && opener !== tab && this.#win.gBrowser.tabs.includes(opener)) {
      if (this.#data(opener).pinned) {
        this.#place(pid, { folderId: null }, { tab }, 0);
      } else {
        const target = { folderId: this.#folderOf(opener) };
        const items = this.#itemsFor(pid, target);
        this.#place(pid, target, { tab }, items.findIndex(it => it.tab === opener) + 1);
      }
    }
    this.#commit(pid);
  }

  /** Gaps left by a closed tab are harmless: lists sort by position. Saving here would also rewrite state during quit. */
  #closed(tab) {
    this.#changed(profileOf(tab));
  }

  #restored(tab) {
    this.#known.add(tab);
    this.#cache.delete(tab);
    this.#apply(tab);
    if (!this.#ready) return;
    this.#folders = loadFolders(this.#win);
    this.#commit(profileOf(tab));
  }

  #reloadAll() {
    this.#ready = true;
    this.#folders = loadFolders(this.#win);
    const pids = new Set();
    for (const tab of this.#win.gBrowser.tabs) {
      this.#cache.delete(tab);
      this.#apply(tab);
      pids.add(profileOf(tab));
    }
    for (const pid of pids) this.#commit(pid);
  }

  // ---- public model ----

  /** @returns {{pinned: Tab[], items: (Tab|{id,name,collapsed,tabs})[]}} */
  tree(pid) {
    const pinned = this.#itemsFor(pid, { pinned: true }).map(i => i.tab);
    const items = this.#itemsFor(pid, { folderId: null }).map(i =>
      i.folder ? this.#folderView(i.folder) : i.tab
    );
    return { pinned, items };
  }

  #folderView(f) {
    return {
      id: f.id,
      name: f.name,
      collapsed: f.collapsed,
      tabs: this.#itemsFor(f.profileId, { folderId: f.id }).map(i => i.tab),
    };
  }

  pin(tab, on) {
    const pid = profileOf(tab);
    this.#place(pid, on ? { pinned: true } : { folderId: null }, { tab }, on ? undefined : 0);
    this.#commit(pid);
  }

  /**
   * folderId null means top level. A pinned tab with folderId null stays pinned
   * and moves among the pins. Moving a pinned tab into a folder unpins it.
   */
  move(tab, { folderId = null, index } = {}) {
    const pid = profileOf(tab);
    let target;
    if (folderId != null) {
      if (!this.#folders.some(f => f.id === folderId && f.profileId === pid)) {
        throw new Error("unknown folder");
      }
      target = { folderId };
    } else {
      target = this.#data(tab).pinned ? { pinned: true } : { folderId: null };
    }
    this.#place(pid, target, { tab }, index);
    this.#commit(pid);
  }

  createFolder({ profileId = "default", name, index } = {}) {
    const folder = { id: newId(), profileId, name: String(name ?? "Folder"), collapsed: false, position: null };
    this.#folders.push(folder);
    this.#place(profileId, { folderId: null }, { folder }, index);
    this.#commit(profileId);
    return folder.id;
  }

  updateFolder(id, { name, collapsed, index } = {}) {
    const folder = this.#folders.find(f => f.id === id);
    if (!folder) return;
    if (name !== undefined) folder.name = String(name);
    if (collapsed !== undefined) folder.collapsed = !!collapsed;
    if (index !== undefined) this.#place(folder.profileId, { folderId: null }, { folder }, index);
    this.#commit(folder.profileId);
  }

  /** Its tabs move to the top level, where the folder was. */
  removeFolder(id) {
    const folder = this.#folders.find(f => f.id === id);
    if (!folder) return;
    const pid = folder.profileId;
    const top = this.#itemsFor(pid, { folderId: null });
    const tabs = this.#itemsFor(pid, { folderId: id }).map(i => i.tab);
    for (const tab of tabs) this.#data(tab).folderId = null;
    this.#folders = this.#folders.filter(f => f !== folder);
    const next = [...top];
    const at = next.findIndex(it => it.folder === folder);
    next.splice(at < 0 ? next.length : at, at < 0 ? 0 : 1, ...tabs.map(tab => ({ tab })));
    this.#setOrder(next);
    this.#commit(pid);
  }

  setKeepAwake(tab, on) {
    this.#known.add(tab);
    const d = this.#data(tab);
    d.keepAwake = !!on;
    tab.toggleAttribute(KEEP_AWAKE, d.keepAwake);
    this.#save(tab);
    this.#changed(profileOf(tab));
  }
}

const models = new WeakMap();

export const SilverTabs = {
  /** @returns the model for a window (same object every time) */
  for(win) {
    let model = models.get(win);
    if (!model) {
      model = new TabModel(win);
      models.set(win, model);
    }
    return model;
  },
};
