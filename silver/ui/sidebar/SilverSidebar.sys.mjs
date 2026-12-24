/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** Task 8. Draws the active profile's tabs and folders in win.silver.ui.page. */

import { SilverProfiles } from "resource://silver/core/SilverProfiles.sys.mjs";
import { SilverSuspender } from "resource://silver/core/SilverSuspender.sys.mjs";
import { SilverKeys } from "resource://silver/core/SilverKeys.sys.mjs";
import { el, addSheet } from "resource://silver/ui/SilverUI.sys.mjs";

const TAB_TOPIC = "silver-tabs-changed";
const PROFILE_TOPIC = "silver-profile-changed";
const PROFILES_TOPIC = "silver-profiles-updated";
const KEEP_AWAKE = "silver-keep-awake";
const PROMPTS = {
  audio: "This tab is playing sound. Unloading it stops the sound. Unload anyway?",
  call: "This tab is in a call. Unloading it ends the call. Unload anyway?",
  form: "This tab has a form with text that may not be saved. Unloading it can lose that text. Unload anyway?",
};

const isFolder = item => item.nodeType === undefined;
const isUnloaded = tab => tab.hasAttribute("pending") || !tab.linkedPanel;
const profileIdOf = win => SilverProfiles.active(win)?.id ?? "default";
const itemOf = new WeakMap(); // row or tile -> {kind: "tab", tab} | {kind: "folder", id}
const nameOf = new WeakMap(); // folder row -> its name element
const pages = new WeakMap(); // window -> live Page
let dragging = null; // {win, kind: "tab", tab} | {win, kind: "folder", id}

/**
 * Index, in a list whose items are keys, where a dropped item lands once dragKey has been
 * removed from the list. overKey is the item under the pointer; after means below its middle.
 * Returns null when there is no such item, which means the end of the list.
 */
export function dropIndex(keys, dragKey, overKey, after) {
  const over = keys.indexOf(overKey);
  if (over < 0) return null;
  let at = over + (after ? 1 : 0);
  const from = keys.indexOf(dragKey);
  if (from >= 0 && from < at) at -= 1;
  return at;
}

/** Keys of one list: "pins", "top", or a folder id. */
function keysOf(tree, list) {
  if (list === "pins") return tree.pinned;
  if (list === "top") return tree.items.map(i => (isFolder(i) ? i.id : i));
  return tree.items.find(i => isFolder(i) && i.id === list)?.tabs ?? [];
}

/** Puts nodes into parent in order, moving only the ones out of place (keeps focus where possible). */
function place(parent, nodes) {
  nodes.forEach((node, i) => {
    if (parent.childNodes[i] !== node) {
      parent.insertBefore(node, parent.childNodes[i] ?? null);
    }
  });
}

class Page {
  #win;
  #doc;
  #root;
  #live;
  #pid = "default";
  #pins;
  #list;
  #newRow;
  #tiles = new Map(); // tab -> tile
  #rows = new Map(); // tab -> row
  #groups = new Map(); // folder id -> group
  #touched = new Set();
  #renameId = null;
  #refocus = null;

  constructor(win, root, live) {
    this.#win = win;
    this.#doc = win.document;
    this.#root = root;
    this.#live = live;
    this.#pins = el(this.#doc, "div", { class: "pins", role: "list", "aria-label": "Pinned tabs", "data-list": "pins" });
    this.#list = el(this.#doc, "div", { class: "list", role: "list", "aria-label": "Tabs", "data-list": "top" });
    this.#newRow = el(this.#doc, "div", {
      class: "row new", role: "button", tabindex: live ? "0" : null, text: "New tab",
    });
    root.classList.toggle("static", !live);
    root.replaceChildren(this.#pins, this.#list);
    if (live) {
      this.#newRow.addEventListener("click", () => this.#newTab());
      this.#newRow.addEventListener("keydown", e => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          this.#newTab();
        }
      });
      root.addEventListener("dragover", e => this.#over(e));
      root.addEventListener("drop", e => this.#drop(e));
      root.addEventListener("dragleave", e => {
        if (!root.contains(e.relatedTarget)) this.#mark(null);
      });
      root.addEventListener("dragend", () => {
        dragging = null;
        this.#mark(null);
      });
    }
  }

  /** The tile or row that shows a tab in this page, or null. */
  elementFor(tab) {
    for (const node of [this.#tiles.get(tab), this.#rows.get(tab)]) {
      if (node?.isConnected) return node;
    }
    return null;
  }

  render(pid) {
    this.#pid = pid;
    const tree = this.#win.silver.tabs.tree(pid);
    this.#touched = new Set([this.#newRow]);
    place(this.#pins, tree.pinned.map(tab => this.#tile(tab)));
    const top = tree.items.map(item => (isFolder(item) ? this.#group(item) : this.#row(item)));
    place(this.#list, [...top, this.#newRow]);
    this.#prune(this.#tiles);
    this.#prune(this.#rows);
    this.#prune(this.#groups);
    if (this.#renameId) {
      const id = this.#renameId;
      this.#renameId = null;
      const group = this.#groups.get(id);
      if (group) this.#rename(group.firstElementChild, id);
    }
    if (this.#refocus?.isConnected) this.#refocus.focus();
    this.#refocus = null;
  }

  /** Asks the next render to start renaming a new folder. */
  createFolder() {
    const id = this.#win.silver.tabs.createFolder({ profileId: profileIdOf(this.#win), name: "New folder" });
    this.#renameId = id;
  }

  #newTab() {
    const win = this.#win;
    if (typeof SilverKeys.has === "function" && SilverKeys.has("palette.open")) {
      SilverKeys.run(win, "palette.open");
      return;
    }
    win.gBrowser.addTab("about:blank", {
      triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
    });
  }

  // ---- building and keeping nodes ----

  /** Reuses the node for a key when this page is live; a static page always builds a new one. */
  #keep(map, key, make) {
    let node = this.#live ? map.get(key) : null;
    if (!node) {
      node = make();
      if (this.#live) map.set(key, node);
    }
    this.#touched.add(node);
    return node;
  }

  #prune(map) {
    for (const [key, node] of map) {
      if (!this.#touched.has(node)) {
        node.remove();
        map.delete(key);
      }
    }
  }

  #tile(tab) {
    const node = this.#keep(this.#tiles, tab, () => this.#makeTile(tab));
    this.#paint(node, tab);
    return node;
  }

  #row(tab) {
    const node = this.#keep(this.#rows, tab, () => this.#makeRow(tab));
    this.#paint(node, tab);
    return node;
  }

  #group(folder) {
    const group = this.#keep(this.#groups, folder.id, () => this.#makeGroup(folder));
    this.#paintFolder(group, folder);
    place(group.lastElementChild, folder.tabs.map(tab => this.#row(tab)));
    return group;
  }

  #icon() {
    const d = this.#doc;
    return el(d, "span", { class: "icon", "aria-hidden": "true" },
      el(d, "img", { class: "favicon", alt: "" }),
      el(d, "span", { class: "dot" }));
  }

  #makeTile(tab) {
    const d = this.#doc;
    const live = this.#live;
    const node = el(d, "div", {
      class: "tile", role: "button", "data-kind": "tab",
      tabindex: live ? "0" : null, draggable: live ? "true" : null,
    }, this.#icon(), el(d, "span", { class: "ring", "aria-hidden": "true" }));
    if (live) this.#wire(node, { kind: "tab", tab });
    return node;
  }

  #makeRow(tab) {
    const d = this.#doc;
    const live = this.#live;
    const node = el(d, "div", {
      class: "row", role: "button", "data-kind": "tab",
      tabindex: live ? "0" : null, draggable: live ? "true" : null,
    }, this.#icon(),
    el(d, "span", { class: "title" }),
    el(d, "span", { class: "sound", role: "img", "aria-label": "Playing sound", text: "\u266A" }),
    el(d, "span", { class: "ring", "aria-hidden": "true" }));
    if (live) {
      const close = el(d, "button", {
        class: "close", type: "button", "aria-label": "Close tab", title: "Close tab", text: "\u00D7",
      });
      close.addEventListener("click", e => {
        e.stopPropagation();
        this.#win.gBrowser.removeTab(tab);
      });
      node.append(close);
      this.#wire(node, { kind: "tab", tab });
    }
    return node;
  }

  #makeGroup(folder) {
    const d = this.#doc;
    const live = this.#live;
    const name = el(d, "span", { class: "name" });
    const head = el(d, "div", {
      class: "row folder", role: "button", "data-kind": "folder", "aria-expanded": "true",
      tabindex: live ? "0" : null, draggable: live ? "true" : null,
    }, el(d, "span", { class: "chevron", "aria-hidden": "true" }), name);
    nameOf.set(head, name);
    if (live) this.#wire(head, { kind: "folder", id: folder.id });
    const body = el(d, "div", { class: "body", role: "list", "data-list": folder.id });
    return el(d, "div", { class: "group" }, head, body);
  }

  /** Shows a tab's state: selection, unloaded marker, icon, sound and title. */
  #paint(node, tab) {
    const unloaded = isUnloaded(tab);
    const label = tab.label ?? "";
    const tip = unloaded ? `${label} (Unloaded)` : label;
    node.classList.toggle("selected", tab.selected);
    node.classList.toggle("unloaded", unloaded);
    if (tab.selected) node.setAttribute("aria-current", "true");
    else node.removeAttribute("aria-current");
    node.setAttribute("title", tip);
    if (node.classList.contains("tile")) node.setAttribute("aria-label", tip);
    const icon = this.#win.gBrowser.getIcon(tab);
    const url = typeof icon === "string" && /^https?:/i.test(icon) ? icon : "";
    const img = node.querySelector(".favicon");
    if (url) {
      if (img.getAttribute("src") !== url) img.setAttribute("src", url);
    } else {
      img.removeAttribute("src");
    }
    img.hidden = !url;
    node.querySelector(".dot").hidden = !!url;
    const sound = node.querySelector(".sound");
    if (sound) sound.hidden = !tab.hasAttribute("soundplaying");
    node.querySelector(".ring").hidden = !unloaded;
    const title = node.querySelector(".title");
    if (title) title.textContent = label;
  }

  #paintFolder(group, folder) {
    const head = group.firstElementChild;
    head.setAttribute("aria-expanded", folder.collapsed ? "false" : "true");
    head.setAttribute("title", folder.name);
    nameOf.get(head).textContent = folder.name;
    group.lastElementChild.hidden = folder.collapsed;
  }

  // ---- events on one node ----

  #wire(node, item) {
    itemOf.set(node, item);
    node.addEventListener("dragstart", e => {
      dragging = item.kind === "tab"
        ? { win: this.#win, kind: "tab", tab: item.tab }
        : { win: this.#win, kind: "folder", id: item.id };
      if (e.dataTransfer) {
        e.dataTransfer.setData("application/x-silver-item", item.kind);
        e.dataTransfer.effectAllowed = "move";
      }
    });
    node.addEventListener("contextmenu", e => {
      e.preventDefault();
      this.#menu(e, node, item);
    });
    node.addEventListener("keydown", e => this.#key(e, node, item));
    if (item.kind === "tab") {
      const { tab } = item;
      node.addEventListener("click", () => {
        this.#win.gBrowser.selectedTab = tab;
      });
      node.addEventListener("auxclick", e => {
        if (e.button !== 1) return;
        e.preventDefault();
        this.#win.gBrowser.removeTab(tab);
      });
    } else {
      node.addEventListener("click", e => {
        if (e.target.closest(".rename")) return;
        this.#toggle(node, item.id);
      });
      node.addEventListener("dblclick", e => {
        if (e.target.closest(".rename")) return;
        this.#rename(node, item.id);
      });
    }
  }

  #toggle(node, id) {
    const open = node.getAttribute("aria-expanded") === "true";
    this.#win.silver.tabs.updateFolder(id, { collapsed: open });
  }

  #key(e, node, item) {
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      this.#reorder(node, item, e.key === "ArrowUp" ? -1 : 1);
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (item.kind === "tab") this.#win.gBrowser.selectedTab = item.tab;
      else this.#toggle(node, item.id);
    } else if (e.key === "F2" && item.kind === "folder") {
      e.preventDefault();
      this.#rename(node, item.id);
    }
  }

  /** Moves a row or folder one place up or down with the keyboard. */
  #reorder(node, item, dir) {
    if (node.classList.contains("tile")) return;
    const model = this.#win.silver.tabs;
    const unit = item.kind === "folder" ? node.parentElement : node;
    const parent = unit.parentElement;
    const siblings = [...parent.children].filter(c => c !== this.#newRow && c.matches(".row, .group"));
    const i = siblings.indexOf(unit);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= siblings.length) return;
    // The neighbour's index is the right slot both ways, because the moved item is removed first.
    if (item.kind === "folder") model.updateFolder(item.id, { index: j });
    else if (parent.dataset.list === "top") model.move(item.tab, { index: j });
    else model.move(item.tab, { folderId: parent.dataset.list, index: j });
    this.#refocus = node;
  }

  /** Inline rename of a folder. Enter saves, Escape or leaving the field cancels. */
  #rename(head, id) {
    const name = nameOf.get(head);
    const folder = this.#win.silver.tabs.tree(this.#pid).items.find(i => isFolder(i) && i.id === id);
    if (!name || !folder || head.querySelector(".rename")) return;
    const input = el(this.#doc, "input", { class: "rename", type: "text", "aria-label": "Folder name", maxlength: "80" });
    input.value = folder.name;
    name.replaceWith(input);
    let done = false;
    const finish = save => {
      if (done) return;
      done = true;
      const value = input.value.trim();
      if (input.isConnected) input.replaceWith(name);
      if (save && value && value !== folder.name) this.#win.silver.tabs.updateFolder(id, { name: value });
      head.focus();
    };
    input.addEventListener("keydown", e => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        finish(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        finish(false);
      }
    });
    input.addEventListener("blur", () => finish(false));
    input.addEventListener("click", e => e.stopPropagation());
    input.addEventListener("dblclick", e => e.stopPropagation());
    input.focus();
    input.select();
  }

  // ---- drag and drop ----

  #mark(loc) {
    for (const node of this.#root.querySelectorAll("[data-drop]")) {
      if (node !== loc?.node) node.removeAttribute("data-drop");
    }
    if (loc?.mode) loc.node.setAttribute("data-drop", loc.mode);
  }

  #over(e) {
    const loc = this.#locate(e);
    this.#mark(loc);
    if (loc) {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    }
  }

  #drop(e) {
    const loc = this.#locate(e);
    this.#mark(null);
    if (!loc) return;
    e.preventDefault();
    const d = dragging;
    dragging = null;
    this.#apply(d, loc);
  }

  /** Where the dragged item would land under the pointer: {list, index, mode, node}, or null. */
  #locate(e) {
    const d = dragging;
    if (!d || d.win !== this.#win || typeof e.target?.closest !== "function") return null;
    const hit = e.target.closest(".row, .tile, [data-list]");
    const list = hit?.closest("[data-list]")?.dataset.list;
    if (!list) return null;
    if (list === "pins" && d.kind === "folder") return null;
    if (d.kind === "folder" && list !== "top") return null;
    const dragKey = d.kind === "tab" ? d.tab : d.id;
    const item = itemOf.get(hit);
    let target = list;
    let over = null;
    let after = false;
    let mode = null;
    if (item) {
      const r = hit.getBoundingClientRect();
      const horizontal = hit.classList.contains("tile");
      const frac = horizontal ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height;
      if (item.kind === "folder" && d.kind === "tab" && frac > 0.25 && frac < 0.75) {
        target = item.id;
        mode = "into";
      } else {
        over = item.kind === "tab" ? item.tab : item.id;
        after = frac >= 0.5;
        mode = after ? "after" : "before";
      }
    }
    if (over !== null && over === dragKey) return null;
    const keys = keysOf(this.#win.silver.tabs.tree(this.#pid), target);
    const index = over === null ? null : dropIndex(keys, dragKey, over, after);
    return { list: target, index, mode, node: hit };
  }

  /** Applies a drop through SilverTabs only. */
  #apply(d, loc) {
    const model = this.#win.silver.tabs;
    if (d.kind === "folder") {
      model.updateFolder(d.id, { index: loc.index });
      return;
    }
    const { tab } = d;
    const pinned = model.tree(this.#pid).pinned.includes(tab);
    if (loc.list === "pins") {
      if (!pinned) model.pin(tab, true);
      model.move(tab, { index: loc.index });
    } else if (loc.list === "top") {
      if (pinned) model.pin(tab, false);
      model.move(tab, { index: loc.index });
    } else {
      model.move(tab, { folderId: loc.list, index: loc.index });
    }
  }

  // ---- context menu ----

  #menu(e, node, item) {
    const doc = this.#doc;
    const model = this.#win.silver.tabs;
    const pid = this.#pid;
    const popup = doc.createXULElement("menupopup");
    const add = (parent, label, fn, attrs = {}) => {
      const m = doc.createXULElement("menuitem");
      m.setAttribute("label", label);
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== null && v !== undefined && v !== false) m.setAttribute(k, v === true ? "" : v);
      }
      m.addEventListener("command", fn);
      parent.append(m);
      return m;
    };
    const sep = parent => parent.append(doc.createXULElement("menuseparator"));
    if (item.kind === "tab") {
      const { tab } = item;
      const pinned = model.tree(pid).pinned.includes(tab);
      const keepAwake = tab.hasAttribute(KEEP_AWAKE);
      add(popup, "Reload", () => this.#win.gBrowser.reloadTab(tab));
      add(popup, pinned ? "Unpin" : "Pin", () => model.pin(tab, !pinned));
      add(popup, "Keep awake", () => model.setKeepAwake(tab, !keepAwake),
        { type: "checkbox", checked: keepAwake ? "true" : null });
      add(popup, "Unload tab", () => this.#unload(tab));
      sep(popup);
      const moveMenu = doc.createXULElement("menu");
      moveMenu.setAttribute("label", "Move to folder");
      const sub = doc.createXULElement("menupopup");
      moveMenu.append(sub);
      add(sub, "Top level", () => model.move(tab, { folderId: null }));
      for (const folder of model.tree(pid).items.filter(isFolder)) {
        add(sub, folder.name, () => model.move(tab, { folderId: folder.id }));
      }
      sep(sub);
      add(sub, "New folder", () => {
        const folderId = model.createFolder({ profileId: pid, name: "New folder" });
        model.move(tab, { folderId });
      });
      popup.append(moveMenu);
      add(popup, "Duplicate", () => this.#win.gBrowser.duplicateTab(tab));
      sep(popup);
      add(popup, "Close", () => this.#win.gBrowser.removeTab(tab));
    } else {
      add(popup, "Rename", () => this.#rename(node, item.id));
      add(popup, "Remove folder", () => model.removeFolder(item.id));
    }
    doc.getElementById("mainPopupSet").append(popup);
    popup.addEventListener("popuphidden", () => popup.remove());
    if (e.clientX || e.clientY) popup.openPopupAtScreen(e.screenX, e.screenY, true);
    else popup.openPopup(node, "after_start", 0, 0, true, false);
  }

  /** Unloads a tab; asks first when the tab would lose something. */
  async #unload(tab) {
    let result = await SilverSuspender.unload(tab);
    if (!result.ok && Object.hasOwn(PROMPTS, result.reason)) {
      if (await SilverSidebar.confirmUnload(this.#win, result.reason)) {
        result = await SilverSuspender.unload(tab, { force: true });
      }
    }
    return result;
  }
}

export const SilverSidebar = {
  init(win) {
    const doc = win.document;
    addSheet(win, "ui/sidebar/sidebar.css");
    const live = new Page(win, win.silver.ui.page, true);
    pages.set(win, live);
    const newFolder = el(doc, "button", {
      class: "new-folder", type: "button", "aria-label": "New folder", title: "New folder", text: "New folder",
    });
    newFolder.addEventListener("click", () => live.createFolder());
    win.silver.ui.top.append(newFolder);

    const refresh = () => live.render(profileIdOf(win));
    const observer = {
      observe(subject, topic) {
        if (topic === PROFILES_TOPIC || subject === win) refresh();
      },
    };
    const topics = [TAB_TOPIC, PROFILE_TOPIC, PROFILES_TOPIC];
    for (const topic of topics) Services.obs.addObserver(observer, topic);
    const tabs = win.gBrowser.tabContainer;
    tabs.addEventListener("TabSelect", refresh);
    win.addEventListener("unload", () => {
      for (const topic of topics) Services.obs.removeObserver(observer, topic);
      tabs.removeEventListener("TabSelect", refresh);
    }, { once: true });
    refresh();
  },

  /** Draws any profile's page into container, without interaction. Used for swipe previews. */
  renderPage(win, profileId, container) {
    const root = el(win.document, "div", { class: "page-preview" });
    container.replaceChildren(root);
    new Page(win, root, false).render(profileId);
  },

  /** The tile or row showing a tab in the live page, or null. */
  elementFor(win, tab) {
    return pages.get(win)?.elementFor(tab) ?? null;
  },

  /** Asks before unloading a tab that would lose audio, a call or form text. True means unload. */
  confirmUnload(win, reason) {
    const P = Services.prompt;
    const flags = P.BUTTON_POS_0 * P.BUTTON_TITLE_IS_STRING
      + P.BUTTON_POS_1 * P.BUTTON_TITLE_IS_STRING
      + P.BUTTON_POS_1_DEFAULT;
    const choice = P.confirmEx(win, "Unload tab?", PROMPTS[reason] ?? "", flags, "Unload", "Cancel", null, null, {});
    return choice === 0;
  },
};
