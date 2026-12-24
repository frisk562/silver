/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Every Silver command and its shortcut. Modules register commands here and never listen for shortcuts themselves.
 * Shortcut format: "Accel+Shift+Alt+Ctrl+Key". Accel is Cmd on macOS and Ctrl on Windows; Ctrl is the real Control
 * key on macOS only. "" means none. The user's changes live in the pref "silver.keys" as JSON {id: keys}.
 */
import { Platform } from "resource://silver/platform/Platform.sys.mjs";

const PREF = "silver.keys";
const CHANGED = "silver-keys-changed";
const commands = new Map();
let cachedRaw = null;
let cachedOverrides = {};

const MODIFIERS = new Map([
  ["accel", "accel"], ["cmd", "accel"], ["command", "accel"], ["meta", "accel"],
  ["ctrl", "ctrl"], ["control", "ctrl"], ["alt", "alt"], ["option", "alt"], ["shift", "shift"],
]);
const NAMED = new Map([
  ["tab", "Tab"], ["space", "Space"], ["esc", "Esc"], ["escape", "Esc"], ["enter", "Enter"], ["return", "Enter"],
  ["backspace", "Backspace"], ["delete", "Delete"], ["del", "Delete"], ["insert", "Insert"], ["home", "Home"],
  ["end", "End"], ["pageup", "PageUp"], ["pagedown", "PageDown"], ["left", "Left"], ["arrowleft", "Left"],
  ["right", "Right"], ["arrowright", "Right"], ["up", "Up"], ["arrowup", "Up"], ["down", "Down"], ["arrowdown", "Down"],
]);
const SYMBOL_CODES = new Map([
  ["Minus", "-"], ["Equal", "="], ["BracketLeft", "["], ["BracketRight", "]"], ["Backslash", "\\"],
  ["Semicolon", ";"], ["Quote", "'"], ["Comma", ","], ["Period", "."], ["Slash", "/"], ["Backquote", "`"],
]);

/** Key name to its canonical form, or null when it is not a key we accept. */
function canonKey(name) {
  if (name.length === 1) {
    return /[A-Za-z0-9]/.test(name) ? name.toUpperCase() : name;
  }
  const f = /^f(\d{1,2})$/i.exec(name);
  if (f) {
    const n = Number(f[1]);
    return n >= 1 && n <= 12 ? `F${n}` : null;
  }
  return NAMED.get(name.replace(/_/g, "").toLowerCase()) ?? null;
}

/** Joins flags and a key name in canonical order. On Windows Ctrl is the same key as Accel. */
function make(flags, key) {
  const f = { ...flags };
  if (Platform.ctrlIsAccel && f.ctrl) {
    f.accel = true;
    f.ctrl = false;
  }
  return [f.accel && "Accel", f.shift && "Shift", f.alt && "Alt", f.ctrl && "Ctrl"]
    .filter(Boolean)
    .concat(key)
    .join("+");
}

/** Splits "Accel+Shift+K" into modifiers and key. Handles the "+" key. */
function split(s) {
  if (s === "+") {
    return { mods: [], key: "+" };
  }
  if (s.endsWith("++")) {
    return { mods: s.slice(0, -2).split("+").filter(Boolean), key: "+" };
  }
  const i = s.lastIndexOf("+");
  return { mods: s.slice(0, Math.max(i, 0)).split("+").filter(Boolean), key: s.slice(i + 1) };
}

/** Canonical shortcut for text such as "alt+accel+k". Returns "" for none and null when the text is not a shortcut. */
function normalize(text) {
  if (typeof text !== "string") {
    return null;
  }
  const s = text.trim();
  if (!s) {
    return "";
  }
  const { mods, key } = split(s);
  const flags = { accel: false, ctrl: false, alt: false, shift: false };
  for (const mod of mods) {
    const name = MODIFIERS.get(mod.trim().toLowerCase());
    if (!name || flags[name]) {
      return null;
    }
    flags[name] = true;
  }
  const name = canonKey(key.trim());
  return name ? make(flags, name) : null;
}

/** Why a canonical shortcut is refused, or "" when it is allowed. */
function check(canon) {
  if (!canon) {
    return "";
  }
  if (Platform.reserved.includes(canon)) {
    return "reserved";
  }
  const { mods, key } = split(canon);
  if (/^F\d+$/.test(key)) {
    return "";
  }
  if (!mods.some(m => m === "Accel" || m === "Alt" || m === "Ctrl")) {
    return "needs-modifier";
  }
  return "";
}

/** The key name of a keydown event. event.code is used for letters and digits that event.key does not give. */
function eventName(e) {
  const code = /^(?:Key|Digit)([A-Z0-9])$/.exec(e.code ?? "")?.[1] ?? null;
  const k = e.key ?? "";
  if (/^[A-Za-z0-9]$/.test(k) && !(e.altKey && code && code !== k.toUpperCase())) {
    return k;
  }
  if (code) {
    return code;
  }
  if (/^[\x21-\x7e]$/.test(k)) {
    return k;
  }
  if (SYMBOL_CODES.has(e.code)) {
    return SYMBOL_CODES.get(e.code);
  }
  if (k === " ") {
    return "Space";
  }
  return k.length > 1 ? k : null;
}

function parseOverrides(raw) {
  let obj;
  try {
    obj = JSON.parse(raw || "{}");
  } catch {
    return {};
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return {};
  }
  const out = {};
  for (const [id, keys] of Object.entries(obj)) {
    const canon = typeof keys === "string" ? normalize(keys) : null;
    if (canon !== null) {
      out[id] = canon;
    }
  }
  return out;
}

/** The user's changes. A broken pref counts as empty. */
function overrides() {
  let raw = "";
  try {
    raw = Services.prefs.getStringPref(PREF, "");
  } catch {}
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedOverrides = parseOverrides(raw);
  }
  return cachedOverrides;
}

function keysOf(c) {
  const ov = overrides();
  return Object.hasOwn(ov, c.id) ? ov[c.id] : c.default;
}

function save(obj) {
  if (Object.keys(obj).length) {
    Services.prefs.setStringPref(PREF, JSON.stringify(obj));
  } else {
    Services.prefs.clearUserPref(PREF);
  }
  Services.obs.notifyObservers(null, CHANGED);
}

export const SilverKeys = {
  /** run(win) is called with the window in front. Registering the same id again does nothing. */
  register({ id, label, default: key = "", run, builtin = false }) {
    if (!commands.has(id)) {
      commands.set(id, { id, label, default: normalize(key) ?? "", run, builtin });
    }
  },
  /** Runs a command by id, as its shortcut would. */
  run(win, id) {
    return commands.get(id)?.run(win);
  },
  /** @returns {{id, label, default, keys, builtin}[]} keys is the shortcut in use now */
  list() {
    return [...commands.values()].map(c => ({
      id: c.id, label: c.label, default: c.default, keys: keysOf(c), builtin: c.builtin,
    }));
  },
  /** The id of the command that uses these canonical keys, or null. */
  find(keys) {
    if (!keys) {
      return null;
    }
    for (const c of commands.values()) {
      if (keysOf(c) === keys) {
        return c.id;
      }
    }
    return null;
  },
  /** Canonical form of text, "" for none, null when it is not a shortcut. */
  normalize,
  /** Canonical form from flags and a key name, or null. */
  build(flags, name) {
    const key = canonKey(name);
    return key ? make(flags, key) : null;
  },
  /** Canonical shortcut of a keydown event, or null for keys that are only modifiers. */
  fromEvent(e) {
    const name = eventName(e);
    if (!name) {
      return null;
    }
    const mac = Platform.accelKey === "meta";
    return SilverKeys.build({
      accel: mac ? e.metaKey : e.ctrlKey,
      ctrl: mac && e.ctrlKey,
      alt: e.altKey,
      shift: e.shiftKey,
    }, name);
  },
  /** Why these canonical keys are refused, or "" when allowed. */
  check,
  /** Sets the shortcut of a command. Refused keys change nothing. conflict is the id of the command that has them. */
  set(id, keys) {
    const c = commands.get(id);
    if (!c) {
      return { ok: false, conflict: null, reason: "unknown" };
    }
    const canon = normalize(keys);
    if (canon === null) {
      return { ok: false, conflict: null, reason: "invalid" };
    }
    const reason = check(canon);
    if (reason) {
      return { ok: false, conflict: null, reason };
    }
    if (canon) {
      for (const other of commands.values()) {
        if (other.id !== id && keysOf(other) === canon) {
          return { ok: false, conflict: other.id, reason: "conflict" };
        }
      }
    }
    const ov = { ...overrides() };
    if (canon === c.default) {
      delete ov[id];
    } else {
      ov[id] = canon;
    }
    save(ov);
    return { ok: true, conflict: null, reason: "" };
  },
  /** Puts one command back to its default shortcut. */
  reset(id) {
    const ov = { ...overrides() };
    delete ov[id];
    save(ov);
  },
  /** Puts every command back to its default shortcut. */
  resetAll() {
    save({});
  },
};
