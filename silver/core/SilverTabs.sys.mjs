/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Sidebar model on top of gBrowser: pins, folders and order, per profile.
 * Tab state is saved with SessionStore.setCustomTabValue(tab, "silver", json),
 * folders with SessionStore.setCustomWindowValue(win, "silver-folders", json).
 * Dispatches "silver-tabs-changed" on Services.obs (subject = window, data = profileId).
 */
export const SilverTabs = {
  /** @returns the model for a window (same object every time) */
  for(win) { throw new Error("not implemented"); },
};
/*
 * Model object:
 *   tree(profileId) -> { pinned: Tab[], items: (Tab | Folder)[] }
 *       Folder = { id, name, collapsed, tabs: Tab[] }    Tab = the real gBrowser tab element
 *   pin(tab, bool)                 Silver pins are ours: never call gBrowser.pinTab
 *   move(tab, {folderId, index})   folderId null = top level; index counts within that list
 *   createFolder({profileId, name, index}) -> id
 *   updateFolder(id, {name, collapsed, index})     removeFolder(id)  its tabs move to top level
 *   setKeepAwake(tab, bool)        sets the attribute "silver-keep-awake" on the tab
 */
