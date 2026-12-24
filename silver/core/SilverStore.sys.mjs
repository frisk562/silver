/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * History and bookmarks, one SQLite file per profile:
 * <profileDir>/silver/store-<profileId>.sqlite. All methods are async.
 * Times are ms since epoch. Search is case-insensitive over title and url.
 */
export const SilverStore = {
  /** @returns the store for a profile (same object every time) */
  for(profileId) { throw new Error("not implemented"); },
  /** Closes and deletes a profile's file. */
  async destroy(profileId) { throw new Error("not implemented"); },
};
/*
 * Store object:
 *   addVisit({url, title, time})            http(s) only; bumps visit count, updates title
 *   searchHistory(query, limit)             -> [{url, title, lastVisit, visits}]  best first
 *   recentHistory(limit, before?)           -> same rows, newest first
 *   removeHistory(url)                      clearHistory({since} = {})  no since = everything
 *   bookmarks()                             -> [{id, url, title, folderId, position}]  url null = folder
 *   addBookmark({url, title, folderId})     -> id       updateBookmark(id, {title, url, folderId, position})
 *   removeBookmark(id)                      removes children too
 *   searchBookmarks(query, limit)           -> bookmarks without folders
 */
