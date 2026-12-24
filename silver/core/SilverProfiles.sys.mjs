/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Profiles. Each one is backed by its own Gecko container (userContextId).
 * Saved in <profileDir>/silver/profiles.json.
 *
 * @typedef {{id: string, name: string, icon: string, color: string, containerId: number}} Profile
 * Observer topics (data = profile id): "silver-profile-changed" (subject = window),
 * "silver-profiles-updated".
 */
export const SilverProfiles = {
  /** Loads saved profiles synchronously; creates "Personal" on first run. */
  init() {},
  /** Restores this window's active profile and makes new tabs open in its container. */
  initWindow(win) {},
  /** @returns {Profile[]} in display order */
  list() { return []; },
  /** @returns {Profile|null} */
  get(id) { return null; },
  /** @returns {Profile|null} null for private windows */
  active(win) { return null; },
  /** @returns {Profile} also creates the container */
  create({ name, icon, color }) { throw new Error("not implemented"); },
  /** patch may hold name, icon, color */
  update(id, patch) { throw new Error("not implemented"); },
  /** Closes its tabs, wipes its container's data. Refuses to remove the last one. @returns {Promise<void>} */
  async remove(id) { throw new Error("not implemented"); },
  switchTo(win, id) { throw new Error("not implemented"); },
  containerId(id) { return this.get(id)?.containerId ?? 0; },
  /** @returns {Profile|null} the profile that owns a tab */
  forTab(tab) { return this.list().find(p => p.containerId === tab.userContextId) ?? null; },
};
