/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Unloads background tabs with gBrowser.discardBrowser.
 * Pref "silver.suspend.minutes" (default 10, 0 = off).
 * Never unloads: selected, already unloaded, playing audio, in a call (camera, microphone or
 * screen sharing), attribute "silver-keep-awake", or with unsaved form input.
 */
export const SilverSuspender = {
  start(win) {},
  /** @returns {Promise<{ok: boolean, reason: string}>} reason: "" | "selected" | "discarded" | "audio" | "call" | "keep-awake" | "form" */
  async canSuspend(tab) { return { ok: false, reason: "not implemented" }; },
  /** @returns {Promise<boolean>} true if it was unloaded */
  async suspend(tab) { return false; },
  /** Unloads every tab of that container, with the same exceptions. */
  async onProfileInactive(win, containerId) {},
};
