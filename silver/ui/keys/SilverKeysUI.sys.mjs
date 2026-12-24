/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Task 13. One capturing keydown listener per window runs the commands. Firefox's own actions are builtin commands.
 * The settings panel (command "settings.keys") changes shortcuts.
 */
import { SilverKeys } from "resource://silver/core/SilverKeys.sys.mjs";
import { SilverProfiles } from "resource://silver/core/SilverProfiles.sys.mjs";
import { Platform } from "resource://silver/platform/Platform.sys.mjs";
import { el, addSheet } from "resource://silver/ui/SilverUI.sys.mjs";

const CHANGED = "silver-keys-changed";
const PROMPT = "Press the new shortcut. Esc cancels, Backspace removes it.";
const REPEATABLE = new Set(["tab.next", "tab.previous"]);
const REASONS = {
  invalid: "That is not a shortcut.",
  "needs-modifier": Platform.hint,
  reserved: "The system keeps that shortcut.",
  unknown: "Unknown command.",
};
// Firefox commands that ours replace. Their <key> elements go even after the user picks another shortcut for ours.
const REPLACED = new Set([
  "cmd_close", "cmd_newNavigator", "cmd_newNavigatorTabNoEvent", "Browser:OpenLocation", "Browser:Back", "Browser:Forward",
  "Browser:Reload", "Browser:ReloadSkipCache", "Browser:SearchTabs", "cmd_find", "cmd_print", "cmd_fullZoomReduce",
  "cmd_fullZoomEnlarge", "cmd_fullZoomReset", "Tools:Search", "Tools:PrivateBrowsing", "Tools:Downloads",
  "History:UndoCloseTab", "History:RestoreLastClosedTabOrWindowOrSession",
]);
const REPLACED_IDS = /Bookmark|History|Sidebar|key_openDownloads|key_showAllTabs|key_select(Tab|LastTab)|key_search/i;
const panels = new WeakMap();

const hasModifier = e => e.ctrlKey || e.metaKey || e.altKey || e.shiftKey;

/** The active profile's tabs in sidebar order. Never another profile's: selecting one would switch profile. */
export function sidebarTabs(win) {
  const { pinned, items } = win.silver.tabs.tree(SilverProfiles.active(win)?.id ?? "default");
  return [...pinned, ...items.flatMap(item => item.tabs ?? [item])];
}

function command(win, id) {
  win.document.getElementById(id)?.doCommand();
}

function cycle(win, step) {
  const tabs = sidebarTabs(win);
  if (!tabs.length) {
    return;
  }
  const at = tabs.indexOf(win.gBrowser.selectedTab);
  win.gBrowser.selectedTab = tabs[(at + step + tabs.length) % tabs.length];
}

function jump(win, index) {
  const tabs = sidebarTabs(win);
  const tab = index < 0 ? tabs.at(-1) : tabs[index];
  if (tab) {
    win.gBrowser.selectedTab = tab;
  }
}

// [id, label, default on macOS, default on Windows, run(win)]
const BUILTIN = [
  ["tab.close", "Close tab", "Accel+W", "Accel+W", win => win.gBrowser.removeCurrentTab()],
  ["tab.reopen", "Reopen closed tab", "Accel+Shift+T", "Accel+Shift+T", win => command(win, "History:UndoCloseTab")],
  ["tab.next", "Next tab", "Ctrl+Tab", "Ctrl+Tab", win => cycle(win, 1)],
  ["tab.previous", "Previous tab", "Ctrl+Shift+Tab", "Ctrl+Shift+Tab", win => cycle(win, -1)],
  ...[1, 2, 3, 4, 5, 6, 7, 8].map(n => [`tab.${n}`, `Go to tab ${n}`, `Accel+${n}`, `Accel+${n}`, win => jump(win, n - 1)]),
  ["tab.last", "Go to last tab", "Accel+9", "Accel+9", win => jump(win, -1)],
  ["page.reload", "Reload", "Accel+R", "Accel+R", win => command(win, "Browser:Reload")],
  ["page.reloadHard", "Reload ignoring cache", "Accel+Shift+R", "Accel+Shift+R", win => command(win, "Browser:ReloadSkipCache")],
  ["page.back", "Back", "Accel+[", "Alt+Left", win => command(win, "Browser:Back")],
  ["page.forward", "Forward", "Accel+]", "Alt+Right", win => command(win, "Browser:Forward")],
  ["page.find", "Find in page", "Accel+F", "Accel+F", win => command(win, "cmd_find")],
  ["page.zoomIn", "Zoom in", "Accel+=", "Accel+=", win => command(win, "cmd_fullZoomEnlarge")],
  ["page.zoomOut", "Zoom out", "Accel+-", "Accel+-", win => command(win, "cmd_fullZoomReduce")],
  ["page.zoomReset", "Actual size", "Accel+0", "Accel+0", win => command(win, "cmd_fullZoomReset")],
  ["page.print", "Print", "Accel+P", "Accel+P", win => command(win, "cmd_print")],
  ["window.new", "New window", "Accel+N", "Accel+N", win => win.OpenBrowserWindow()],
  ["window.private", "New private window", "Accel+Shift+N", "Accel+Shift+N", win => win.OpenBrowserWindow({ private: true })],
  ["downloads.open", "Downloads", "Accel+Alt+L", "Accel+Shift+J", win => command(win, "Tools:Downloads")],
  ["sidebar.toggle", "Toggle sidebar", "Accel+Shift+S", "Accel+Shift+S", win => {
    const sidebar = win.silver.ui.sidebar;
    sidebar.hidden = !sidebar.hidden;
  }],
  ["window.fullscreen", "Full screen", "Accel+Ctrl+F", "F11", win => win.BrowserFullScreen()],
];

for (const [id, label, macKeys, winKeys, run] of BUILTIN) {
  SilverKeys.register({ id, label, default: Platform.isMac ? macKeys : winKeys, run, builtin: true });
}
SilverKeys.register({
  id: "settings.keys",
  label: "Keyboard shortcuts",
  default: "Accel+Alt+K",
  run: win => panels.get(win)?.open(),
});

/** The shortcut of a Firefox <key> element as canonical keys, or null. */
function comboOf(key) {
  let name = key.getAttribute("key");
  if (!name) {
    const code = key.getAttribute("keycode") ?? "";
    if (!code.startsWith("VK_")) {
      return null;
    }
    name = code.slice(3);
  }
  const mods = new Set((key.getAttribute("modifiers") ?? "").split(/[\s,]+/));
  const mac = Platform.isMac;
  return SilverKeys.build({
    accel: mods.has("accel") || (mac ? mods.has("meta") : mods.has("control")),
    ctrl: mac && mods.has("control"),
    alt: mods.has("alt"),
    shift: mods.has("shift"),
  }, name);
}

/** Sets up one window: the shortcut listener, Firefox's own key elements, and the settings panel. */
export const SilverKeysUI = {
  init(win) {
    const doc = win.document;
    addSheet(win, "ui/keys/keys.css");
    const st = { recording: null, message: "", panel: null, search: null, list: null, status: null };

    // Firefox's <key> elements for our shortcuts, and for bookmarks, history and its sidebar, must not also fire.
    const retire = () => {
      const covered = new Set(SilverKeys.list().map(c => c.keys).filter(Boolean));
      for (const key of doc.querySelectorAll("#mainKeyset key")) {
        const name = key.getAttribute("command") ?? "";
        const isF5 = key.getAttribute("keycode") === "VK_F5"; // stays as a second way to reload
        if (covered.has(comboOf(key)) || REPLACED_IDS.test(`${key.id} ${name}`) || (REPLACED.has(name) && !isF5)) {
          // Firefox looks these elements up, also while starting, so they stay but no longer match anything.
          for (const attr of ["key", "keycode", "data-l10n-id"]) {
            key.removeAttribute(attr);
          }
          key.setAttribute("disabled", "true");
        }
      }
    };

    const labelOf = id => SilverKeys.list().find(c => c.id === id)?.label ?? id;

    const render = () => {
      if (!st.panel) {
        return;
      }
      const q = st.search.value.trim().toLowerCase();
      const rows = SilverKeys.list()
        .filter(c => !q || c.label.toLowerCase().includes(q) || c.id.toLowerCase().includes(q))
        .map(c => row(c));
      st.list.replaceChildren(...rows);
      st.status.textContent = st.message;
      if (st.recording) {
        st.list.querySelector(`[data-id="${st.recording}"] .silver-keys-shortcut`)?.focus();
      }
    };

    const row = c => {
      const recording = st.recording === c.id;
      const shown = c.keys ? Platform.format(c.keys) : "None";
      const children = [
        el(doc, "span", { class: "silver-keys-label", text: c.label }),
        el(doc, "button", {
          type: "button",
          class: "silver-keys-shortcut",
          "data-recording": recording,
          "aria-label": `${c.label}: ${recording ? "press the new shortcut" : shown}`,
          title: "Change shortcut",
          onclick: () => startRecording(c.id),
          text: recording ? "Press keys\u2026" : shown,
        }),
      ];
      if (c.keys !== c.default) {
        const reset = c.default ? Platform.format(c.default) : "none";
        children.push(el(doc, "button", {
          type: "button",
          class: "silver-keys-reset",
          "aria-label": `Reset ${c.label} to ${reset}`,
          title: "Reset to default",
          onclick: () => {
            st.recording = null;
            st.message = "";
            SilverKeys.reset(c.id);
          },
        }, "Reset"));
      }
      return el(doc, "div", { class: "silver-keys-row", "data-id": c.id }, ...children);
    };

    const startRecording = id => {
      st.recording = id;
      st.message = PROMPT;
      render();
    };

    const stop = message => {
      st.recording = null;
      st.message = message;
      render();
    };

    // While a shortcut is being recorded, every key goes to the recorder.
    const recordKey = e => {
      if (e.isComposing) {
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      const id = st.recording;
      if (!hasModifier(e) && e.key === "Escape") {
        stop("Cancelled.");
        return;
      }
      if (!hasModifier(e) && e.key === "Backspace") {
        SilverKeys.set(id, "");
        stop("Shortcut removed.");
        return;
      }
      const keys = SilverKeys.fromEvent(e);
      if (!keys) {
        return;
      }
      const r = SilverKeys.set(id, keys);
      if (r.ok) {
        stop(`Saved ${Platform.format(keys)}.`);
        return;
      }
      st.message = r.conflict
        ? `Already used by ${labelOf(r.conflict)}. Remove it there first.`
        : REASONS[r.reason] ?? "That shortcut cannot be used.";
      render();
    };

    const close = () => {
      st.recording = null;
      st.message = "";
      if (st.panel) {
        st.panel.hidden = true;
      }
    };

    const resetAll = () => {
      st.recording = null;
      SilverKeys.resetAll();
      st.message = "All shortcuts are back to their defaults.";
      render();
    };

    const build = () => {
      st.search = el(doc, "input", {
        type: "search",
        class: "silver-keys-search",
        "aria-label": "Search shortcuts",
        placeholder: "Search shortcuts",
        oninput: () => render(),
      });
      st.list = el(doc, "div", { class: "silver-keys-list" });
      st.status = el(doc, "p", { class: "silver-keys-status", role: "status" });
      st.panel = el(doc, "div", {
        id: "silver-keys",
        class: "silver-keys",
        role: "dialog",
        "aria-label": "Keyboard shortcuts",
        hidden: true,
      },
      el(doc, "div", { class: "silver-keys-head" },
        el(doc, "h2", { text: "Keyboard shortcuts" }),
        el(doc, "button", { type: "button", class: "silver-keys-close", "aria-label": "Close", title: "Close", onclick: () => close() }, "\u00d7")),
      st.search,
      st.status,
      st.list,
      el(doc, "div", { class: "silver-keys-foot" },
        el(doc, "button", {
          type: "button",
          class: "silver-keys-resetall",
          title: "Reset every shortcut to its default",
          onclick: () => resetAll(),
        }, "Reset all")));
      win.silver.ui.overlay.append(st.panel);
    };

    const open = () => {
      if (!st.panel) {
        build();
      }
      st.panel.hidden = false;
      render();
      st.search.focus();
    };

    const onKeydown = e => {
      if (st.recording) {
        recordKey(e);
        return;
      }
      if (e.isComposing || e.keyCode === 229) {
        return;
      }
      if (st.panel && !st.panel.hidden && e.key === "Escape" && !hasModifier(e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        close();
        return;
      }
      const keys = SilverKeys.fromEvent(e);
      // "+" usually needs Shift, and means the same as "=" for zooming.
      const id = keys && (SilverKeys.find(keys) ?? (/^Accel\+(Shift\+)?\+$/.test(keys) ? SilverKeys.find("Accel+=") : null));
      if (!id) {
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat && !REPEATABLE.has(id)) {
        return;
      }
      try {
        SilverKeys.run(win, id);
      } catch (err) {
        win.console.error(err);
      }
    };

    win.addEventListener("keydown", onKeydown, true);
    retire();
    // Firefox fills in many keys from its translations, after the window has loaded.
    doc.l10n?.ready.then(retire).catch(console.error);
    panels.set(win, { open });

    const observer = {
      observe() {
        retire();
        render();
      },
    };
    Services.obs.addObserver(observer, CHANGED);
    win.addEventListener("unload", () => Services.obs.removeObserver(observer, CHANGED), { once: true });
  },
};
