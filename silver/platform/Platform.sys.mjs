/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** Task 13. Picks mac.sys.mjs or win.sys.mjs. The only place that asks which system this is. */
import * as mac from "resource://silver/platform/mac.sys.mjs";
import * as winImpl from "resource://silver/platform/win.sys.mjs";

const impl = Services.appinfo.OS === "Darwin" ? mac : winImpl;

export const Platform = {
  isMac: impl.isMac,
  /** "meta" or "control": the event property of the Accel key */
  accelKey: impl.accelKey,
  /** Accel is Ctrl on Windows, so Ctrl and Accel are one key there */
  ctrlIsAccel: impl.ctrlIsAccel,
  /** canonical shortcuts the system keeps */
  reserved: impl.reserved,
  /** hint shown when a shortcut has no modifier */
  hint: impl.hint,
  format: keys => impl.format(keys),
  init: win => impl.init(win),
};
