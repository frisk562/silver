/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** Task 13. Windows: Accel is Ctrl. */
import { addSheet } from "resource://silver/ui/SilverUI.sys.mjs";

export const isMac = false;
export const accelKey = "control";
export const ctrlIsAccel = true;
export const reserved = ["Alt+F4", "Alt+Tab", "Accel+Alt+Delete"];
export const hint = "Shortcuts need Ctrl or Alt, or an F key.";

/** "Accel+Shift+K" to "Ctrl+Shift+K" */
export function format(keys) {
  if (!keys) {
    return "";
  }
  const key = keys.endsWith("+") ? "+" : keys.slice(keys.lastIndexOf("+") + 1);
  const mods = keys.slice(0, keys.length - key.length).replace(/\+$/, "").split("+").filter(Boolean);
  return mods.map(m => (m === "Accel" ? "Ctrl" : m)).concat(key).join("+");
}

export function init(win) {
  win.document.documentElement.classList.add("silver-win");
  addSheet(win, "platform/win.css");
}
