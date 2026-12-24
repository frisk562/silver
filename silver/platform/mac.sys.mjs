/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** Task 13. macOS: Accel is Cmd, Ctrl is the real Control key. */
import { addSheet } from "resource://silver/ui/SilverUI.sys.mjs";

export const isMac = true;
export const accelKey = "meta";
export const ctrlIsAccel = false;
export const reserved = ["Accel+Q", "Accel+H", "Accel+M", "Accel+Tab", "Accel+Space"];
export const hint = "Shortcuts need \u2318, \u2325 or \u2303, or an F key.";

const SYMBOLS = { Accel: "\u2318", Alt: "\u2325", Shift: "\u21e7", Ctrl: "\u2303" };
const ORDER = ["Accel", "Alt", "Shift", "Ctrl"];
const KEYS = { Esc: "\u238b", Tab: "\u21e5", Enter: "\u21a9", Backspace: "\u232b", Delete: "\u2326", Left: "\u2190", Right: "\u2192", Up: "\u2191", Down: "\u2193" };

/** "Accel+Shift+K" to "\u2318\u21e7K" */
export function format(keys) {
  if (!keys) {
    return "";
  }
  const key = keys.endsWith("+") ? "+" : keys.slice(keys.lastIndexOf("+") + 1);
  const mods = keys.slice(0, keys.length - key.length).replace(/\+$/, "").split("+").filter(Boolean);
  mods.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  return mods.map(m => SYMBOLS[m]).join("") + (KEYS[key] ?? key);
}

export function init(win) {
  win.document.documentElement.classList.add("silver-mac");
  addSheet(win, "platform/mac.css");
}
