/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Search for the command palette. SilverSearch.query(win, text) resolves to at most 12 entries,
 * best first: [{kind: "tab"|"bookmark"|"history"|"google"|"url"|"command", title, url, score, tab?, id?}].
 * Tabs come from the window's tabs of the active profile (every tab in a private window).
 * History and bookmarks come from the active profile's store only, never in private windows.
 */

import { SilverKeys } from "resource://silver/core/SilverKeys.sys.mjs";
import { SilverProfiles } from "resource://silver/core/SilverProfiles.sys.mjs";
import { SilverStore } from "resource://silver/core/SilverStore.sys.mjs";
import { setTimeout, clearTimeout } from "resource://gre/modules/Timer.sys.mjs";

const SOURCE_MS = 300;
const MAX_RESULTS = 12;
const DAY = 86400000;
const GOOGLE = "https://www.google.com/search?q=";
const TIER = { prefix: 300, word: 200, substring: 100 };
// Gaps between source bonuses (10) are larger than the largest recency and exact bonuses.
const SOURCE_BONUS = { tab: 30, bookmark: 20, history: 10 };
const ROW_LIMIT = 30;

/** Returns the normalized address for text that looks like one, or null. Only http, https and about. */
function addressFor(text) {
  if (!text || /\s/.test(text)) {
    return null;
  }
  let candidate;
  if (/^(https?|about):/i.test(text)) {
    candidate = text;
  } else if (/^localhost:\d+(?:[/?#]|$)/i.test(text)) {
    candidate = "http://" + text;
  } else if (/^(?:(?:[\p{L}\p{N}-]+\.)+\p{L}[\p{L}\p{N}-]+|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?(?:[/?#].*)?$/iu.test(text)) {
    // Ends in a name or is a full IP address, so "3.5" stays a search.
    candidate = "https://" + text;
  } else {
    return null;
  }
  let url;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (!["http:", "https:", "about:"].includes(url.protocol)) {
    return null;
  }
  return url.href;
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function wordsOf(text) {
  return text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** Best match of a query against lowercased title and host, then url. Returns null when nothing matches. */
function matchOf(q, tokens, title, host, url) {
  const fields = [title, host];
  if (fields.some(f => f.startsWith(q))) {
    return { tier: TIER.prefix, exact: fields.some(f => f === q) };
  }
  const wordLists = fields.map(wordsOf);
  if (tokens.every(t => wordLists.some(list => list.some(w => w.startsWith(t))))) {
    return { tier: TIER.word, exact: false };
  }
  if (tokens.every(t => fields.some(f => f.includes(t)) || url.includes(t))) {
    return { tier: TIER.substring, exact: false };
  }
  return null;
}

function scoreOf(match, kindBonus, recency = 0) {
  return match.tier + kindBonus + (match.exact ? 2 : 0) + recency;
}

function recencyOf(lastVisit, now) {
  const age = now - lastVisit;
  if (age < DAY) {
    return 5;
  }
  return age < 7 * DAY ? 3 : 0;
}

/** Runs one source. A failure or a slow source (over 300 ms) contributes nothing. */
function guard(run) {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve([]), SOURCE_MS);
    Promise.resolve()
      .then(run)
      .then(
        rows => {
          clearTimeout(timer);
          resolve(rows);
        },
        () => {
          clearTimeout(timer);
          resolve([]);
        }
      );
  });
}

function tabsOf(win, profileId, q, tokens) {
  const rows = [];
  for (const tab of win.gBrowser.tabs) {
    // A private window has no profile; it shows its own tabs only.
    if (profileId !== null && SilverProfiles.forTab(tab)?.id !== profileId) {
      continue;
    }
    const url = tab.linkedBrowser?.currentURI?.spec ?? "";
    const title = tab.label || url;
    if (!q && tab.selected) {
      continue; // going to the tab you are on would do nothing
    }
    if (!q) {
      rows.push({ kind: "tab", title, url, tab, lastAccessed: tab.lastAccessed ?? 0, score: 0 });
      continue;
    }
    const match = matchOf(q, tokens, title.toLowerCase(), hostOf(url), url.toLowerCase());
    if (match) {
      rows.push({ kind: "tab", title, url, tab, score: scoreOf(match, SOURCE_BONUS.tab) });
    }
  }
  if (!q) {
    rows.sort((a, b) => b.lastAccessed - a.lastAccessed);
  }
  return rows;
}

async function bookmarkRows(store, q, tokens) {
  const found = await store.searchBookmarks(q, ROW_LIMIT);
  const rows = [];
  for (const row of found) {
    const match = matchOf(q, tokens, row.title.toLowerCase(), hostOf(row.url), row.url.toLowerCase());
    if (match) {
      rows.push({ kind: "bookmark", title: row.title || row.url, url: row.url, id: row.id, score: scoreOf(match, SOURCE_BONUS.bookmark) });
    }
  }
  return rows;
}

async function historyRows(store, q, tokens, now) {
  const found = await store.searchHistory(q, ROW_LIMIT);
  const rows = [];
  for (const row of found) {
    const match = matchOf(q, tokens, row.title.toLowerCase(), hostOf(row.url), row.url.toLowerCase());
    if (match) {
      const recency = recencyOf(row.lastVisit, now);
      rows.push({ kind: "history", title: row.title || row.url, url: row.url, score: scoreOf(match, SOURCE_BONUS.history, recency) });
    }
  }
  return rows;
}

function commandRows(q, tokens) {
  const rows = [];
  for (const command of SilverKeys.list()) {
    const label = String(command.label ?? "");
    const match = matchOf(q, tokens, label.toLowerCase(), "", "");
    if (match) {
      rows.push({ kind: "command", title: label, url: "", id: command.id, score: scoreOf(match, 0) });
    }
  }
  return rows;
}

export const SilverSearch = {
  /** @returns {Promise<Array<{kind, title, url, score, tab?, id?}>>} at most 12 entries, best first */
  async query(win, text) {
    const q = String(text ?? "").trim().toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    const profile = SilverProfiles.active(win);
    const profileId = profile ? profile.id : null;

    if (!q) {
      // The empty palette shows the recent tabs only.
      return tabsOf(win, profileId, "", []).slice(0, MAX_RESULTS);
    }

    const now = Date.now();
    const sources = [guard(async () => tabsOf(win, profileId, q, tokens))];
    if (profileId !== null) {
      const store = SilverStore.for(profileId);
      sources.push(guard(() => bookmarkRows(store, q, tokens)));
      sources.push(guard(() => historyRows(store, q, tokens, now)));
    }
    const [tabs, bookmarks, history] = await Promise.all(sources).then(
      lists => [lists[0], lists[1] ?? [], lists[2] ?? []]
    );

    // Drop duplicates by address, keeping the tab, then the bookmark, then the history row.
    const seen = new Set();
    const merged = [];
    for (const row of [...tabs, ...bookmarks, ...history]) {
      if (seen.has(row.url)) {
        continue;
      }
      seen.add(row.url);
      merged.push(row);
    }
    merged.sort((a, b) => b.score - a.score);

    const address = addressFor(String(text).trim());
    const out = [];
    if (address) {
      out.push({ kind: "url", title: String(text).trim(), url: address, score: 1000 });
    }
    const reserved = (address ? 1 : 0) + 1; // the google entry always fits
    out.push(...merged.slice(0, MAX_RESULTS - reserved));
    out.push({ kind: "google", title: String(text).trim(), url: GOOGLE + encodeURIComponent(String(text).trim()), score: 0 });
    const room = MAX_RESULTS - out.length;
    if (room > 0) {
      const commands = commandRows(q, tokens).sort((a, b) => b.score - a.score);
      out.push(...commands.slice(0, room));
    }
    return out;
  },
};
