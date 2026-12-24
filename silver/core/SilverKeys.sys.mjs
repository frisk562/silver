/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Every Silver command and its shortcut. Modules register commands here and never listen for shortcuts themselves.
 * Shortcut format: "Accel+Shift+K". Accel is Cmd on macOS and Ctrl on Windows. "" means none.
 */
const commands = new Map();

export const SilverKeys = {
  /** run(win) is called with the window in front. Registering the same id again does nothing. */
  register({ id, label, default: key = "", run }) {
    if (!commands.has(id)) {
      commands.set(id, { id, label, default: key, run });
    }
  },
  /** Runs a command by id, as its shortcut would. */
  run(win, id) {
    return commands.get(id).run(win);
  },
  /** @returns {{id, label, default, keys}[]} */
  list() {
    return [...commands.values()].map(({ id, label, default: d }) => ({ id, label, default: d, keys: d }));
  },
};
