/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * History and bookmarks, one SQLite file per profile:
 * <profileDir>/silver/store-<profileId>.sqlite. All methods are async.
 * Times are ms since epoch. Search is case-insensitive over title and url.
 */

import { Sqlite } from "resource://gre/modules/Sqlite.sys.mjs";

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

const SCHEMA_VERSION = 1;
const DAY = 86400000;
const PROFILE_ID = /^[\w-]+$/;
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS history (
     url TEXT NOT NULL UNIQUE,
     title TEXT NOT NULL DEFAULT '',
     last_visit INTEGER NOT NULL,
     visits INTEGER NOT NULL DEFAULT 1)`,
  `CREATE INDEX IF NOT EXISTS history_last_visit ON history(last_visit)`,
  `CREATE TABLE IF NOT EXISTS bookmarks (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     url TEXT,
     title TEXT NOT NULL DEFAULT '',
     folder_id INTEGER REFERENCES bookmarks(id) ON DELETE CASCADE,
     position INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS bookmarks_folder ON bookmarks(folder_id, position)`,
];

const stores = new Map();
let blockerAdded = false;

function isWebUrl(url) {
  if (typeof url !== "string") {
    return false;
  }
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function escapeLike(text) {
  return text.replace(/[\\%_]/g, c => "\\" + c);
}

// Every word of the query must match one of the columns. Returns SQL plus its positional params.
function wordClause(query, columns) {
  const words = String(query ?? "").trim().split(/\s+/).filter(Boolean);
  const clauses = [];
  const params = [];
  for (const word of words) {
    const pattern = `%${escapeLike(word)}%`;
    clauses.push("(" + columns.map(c => `${c} LIKE ? ESCAPE '\\'`).join(" OR ") + ")");
    for (const _ of columns) {
      params.push(pattern);
    }
  }
  return { sql: clauses.length ? clauses.join(" AND ") : "1", params };
}

async function assertFolder(conn, id) {
  const rows = await conn.executeCached("SELECT url FROM bookmarks WHERE id = ?", [id]);
  if (!rows.length || rows[0].getResultByName("url") !== null) {
    throw new Error(`not a folder: ${id}`);
  }
}

async function nextPosition(conn, folderId, exceptId = null) {
  const rows = await conn.executeCached(
    "SELECT COALESCE(MAX(position), -1) + 1 AS next FROM bookmarks WHERE folder_id IS ? AND id IS NOT ?",
    [folderId, exceptId]
  );
  return rows[0].getResultByName("next");
}

function rowToBookmark(row) {
  return {
    id: row.getResultByName("id"),
    url: row.getResultByName("url"),
    title: row.getResultByName("title"),
    folderId: row.getResultByName("folder_id"),
    position: row.getResultByName("position"),
  };
}

class ProfileStore {
  #profileId;
  #opening = null; // promise for the one connection, created on first use

  constructor(profileId) {
    this.#profileId = profileId;
  }

  get #path() {
    return PathUtils.join(PathUtils.profileDir, "silver", `store-${this.#profileId}.sqlite`);
  }

  #db() {
    this.#opening ??= this.#open().catch(e => {
      this.#opening = null;
      throw e;
    });
    return this.#opening;
  }

  async #open() {
    if (!blockerAdded) {
      blockerAdded = true;
      Sqlite.shutdown.addBlocker("Silver: close history and bookmark stores", () => closeAllStores());
    }
    await IOUtils.makeDirectory(PathUtils.join(PathUtils.profileDir, "silver"), {
      createAncestors: true,
      ignoreExisting: true,
    });
    const conn = await Sqlite.openConnection({ path: this.#path });
    try {
      await conn.execute("PRAGMA journal_mode = WAL");
      await conn.execute("PRAGMA foreign_keys = ON");
      const [row] = await conn.execute("PRAGMA user_version");
      if (row.getResultByName("user_version") < SCHEMA_VERSION) {
        await conn.executeTransaction(async () => {
          for (const sql of SCHEMA) {
            await conn.execute(sql);
          }
          await conn.execute(`PRAGMA user_version = ${SCHEMA_VERSION}`);
        });
      }
    } catch (e) {
      await conn.close();
      throw e;
    }
    return conn;
  }

  async close() {
    const opening = this.#opening;
    this.#opening = null;
    if (opening) {
      try {
        await (await opening).close();
      } catch {}
    }
  }

  async addVisit({ url, title = "", time = Date.now() } = {}) {
    if (!isWebUrl(url)) {
      return;
    }
    const conn = await this.#db();
    await conn.executeCached(
      `INSERT INTO history (url, title, last_visit, visits) VALUES (?1, ?2, ?3, 1)
       ON CONFLICT(url) DO UPDATE SET
         title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE history.title END,
         last_visit = MAX(history.last_visit, excluded.last_visit),
         visits = history.visits + 1`,
      [url, String(title ?? ""), Number(time)]
    );
  }

  /** Corrects the title of a page already in history. Does not count as a visit. */
  async setTitle(url, title) {
    if (!title) {
      return;
    }
    const conn = await this.#db();
    await conn.executeCached("UPDATE history SET title = ?2 WHERE url = ?1", [url, String(title)]);
  }

  async searchHistory(query, limit = 20) {
    const conn = await this.#db();
    const q = escapeLike(String(query ?? "").trim());
    const clause = wordClause(query, ["title", "url"]);
    const hostRows = [`https://${q}%`, `http://${q}%`, `https://www.${q}%`, `http://www.${q}%`];
    const rows = await conn.executeCached(
      `SELECT url, title, last_visit, visits,
         CASE WHEN url LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\'
           THEN 0 ELSE 1 END AS host_rank
       FROM history WHERE ${clause.sql}
       ORDER BY host_rank, visits + (last_visit - ?) / ${30 * DAY}.0 DESC
       LIMIT ?`,
      [...hostRows, ...clause.params, Date.now(), Number(limit)]
    );
    return rows.map(historyRow);
  }

  async recentHistory(limit = 20, before = null) {
    const conn = await this.#db();
    const rows = await conn.executeCached(
      `SELECT url, title, last_visit, visits FROM history
       WHERE (? IS NULL OR last_visit < ?)
       ORDER BY last_visit DESC LIMIT ?`,
      [before, before, Number(limit)]
    );
    return rows.map(historyRow);
  }

  async removeHistory(url) {
    const conn = await this.#db();
    await conn.executeCached("DELETE FROM history WHERE url = ?", [url]);
  }

  async clearHistory({ since } = {}) {
    const conn = await this.#db();
    if (since === undefined || since === null) {
      await conn.executeCached("DELETE FROM history");
    } else {
      await conn.executeCached("DELETE FROM history WHERE last_visit >= ?", [Number(since)]);
    }
  }

  async bookmarks() {
    const conn = await this.#db();
    const rows = await conn.executeCached(
      "SELECT id, url, title, folder_id, position FROM bookmarks ORDER BY folder_id, position, id"
    );
    return rows.map(rowToBookmark);
  }

  async addBookmark({ url = null, title = "", folderId = null } = {}) {
    if (url !== null && !isWebUrl(url)) {
      throw new Error("bookmark url must be http or https");
    }
    const conn = await this.#db();
    let id;
    await conn.executeTransaction(async () => {
      if (folderId !== null) {
        await assertFolder(conn, folderId);
      }
      await conn.executeCached(
        "INSERT INTO bookmarks (url, title, folder_id, position) VALUES (?, ?, ?, ?)",
        [url, String(title ?? ""), folderId, await nextPosition(conn, folderId)]
      );
      const [row] = await conn.execute("SELECT last_insert_rowid() AS id");
      id = row.getResultByName("id");
    });
    return id;
  }

  async updateBookmark(id, changes = {}) {
    const conn = await this.#db();
    await conn.executeTransaction(async () => {
      const rows = await conn.executeCached("SELECT url, folder_id FROM bookmarks WHERE id = ?", [id]);
      if (!rows.length) {
        throw new Error(`no bookmark ${id}`);
      }
      const isFolder = rows[0].getResultByName("url") === null;
      const sets = [];
      const params = [];
      if (changes.title !== undefined) {
        sets.push("title = ?");
        params.push(String(changes.title ?? ""));
      }
      if (changes.url !== undefined) {
        if (changes.url === null ? !isFolder : (isFolder || !isWebUrl(changes.url))) {
          throw new Error("invalid url change for this bookmark");
        }
        sets.push("url = ?");
        params.push(changes.url);
      }
      let folderChanged = false;
      if (changes.folderId !== undefined && changes.folderId !== rows[0].getResultByName("folder_id")) {
        if (changes.folderId !== null) {
          await assertFolder(conn, changes.folderId);
          // Walk up from the new parent; reaching this item means a cycle.
          const cycle = await conn.executeCached(
            `WITH RECURSIVE up(id) AS (
               SELECT ?1
               UNION ALL
               SELECT b.folder_id FROM bookmarks b JOIN up ON b.id = up.id
             ) SELECT 1 FROM up WHERE id = ?2 LIMIT 1`,
            [changes.folderId, id]
          );
          if (cycle.length) {
            throw new Error("cannot move a folder into itself or its descendants");
          }
        }
        sets.push("folder_id = ?");
        params.push(changes.folderId);
        folderChanged = true;
      }
      if (changes.position !== undefined) {
        sets.push("position = ?");
        params.push(Number(changes.position));
      } else if (folderChanged) {
        const folderId = changes.folderId ?? null;
        sets.push("position = ?");
        params.push(await nextPosition(conn, folderId, id));
      }
      if (sets.length) {
        await conn.execute(`UPDATE bookmarks SET ${sets.join(", ")} WHERE id = ?`, [...params, id]);
      }
    });
  }

  async removeBookmark(id) {
    const conn = await this.#db();
    await conn.executeCached("DELETE FROM bookmarks WHERE id = ?", [id]);
  }

  async searchBookmarks(query, limit = 20) {
    const conn = await this.#db();
    const clause = wordClause(query, ["title", "url"]);
    const rows = await conn.executeCached(
      `SELECT id, url, title, folder_id, position FROM bookmarks
       WHERE url IS NOT NULL AND ${clause.sql}
       ORDER BY title COLLATE NOCASE, id LIMIT ?`,
      [...clause.params, Number(limit)]
    );
    return rows.map(rowToBookmark);
  }
}

function historyRow(row) {
  return {
    url: row.getResultByName("url"),
    title: row.getResultByName("title"),
    lastVisit: row.getResultByName("last_visit"),
    visits: row.getResultByName("visits"),
  };
}

async function closeAllStores() {
  await Promise.all([...stores.values()].map(store => store.close()));
}

export const SilverStore = {
  /** @returns the store for a profile (same object every time) */
  for(profileId) {
    if (typeof profileId !== "string" || !PROFILE_ID.test(profileId)) {
      throw new Error(`invalid profile id: ${profileId}`);
    }
    let store = stores.get(profileId);
    if (!store) {
      store = new ProfileStore(profileId);
      stores.set(profileId, store);
    }
    return store;
  },
  /** Closes and deletes a profile's file. */
  async destroy(profileId) {
    const store = this.for(profileId);
    stores.delete(profileId);
    await store.close();
    const base = PathUtils.join(PathUtils.profileDir, "silver", `store-${profileId}.sqlite`);
    for (const path of [base, base + "-wal", base + "-shm"]) {
      await IOUtils.remove(path, { ignoreAbsent: true });
    }
  },
};
