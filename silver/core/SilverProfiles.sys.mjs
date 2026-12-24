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

const { ContextualIdentityService } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/contextualidentity/ContextualIdentityService.sys.mjs"
);
const { PrivateBrowsingUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/PrivateBrowsingUtils.sys.mjs"
);
const { SessionStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/sessionstore/SessionStore.sys.mjs"
);
const { AsyncShutdown } = ChromeUtils.importESModule(
  "resource://gre/modules/AsyncShutdown.sys.mjs"
);
const { SilverStore } = ChromeUtils.importESModule("resource://silver/core/SilverStore.sys.mjs");
const { NetUtil } = ChromeUtils.importESModule("resource://gre/modules/NetUtil.sys.mjs");

// Containers only accept fixed icon and color names. Silver's own icon and color live in our JSON.
const CONTAINER_ICON = "fingerprint";
const CONTAINER_COLORS = ["blue", "turquoise", "green", "yellow", "orange", "red", "pink", "purple"];
const DEFAULT_PROFILE = { name: "Personal", icon: "\u{1F642}", color: "#4a90e2" };
const BLANK_URIS = ["about:blank", "about:newtab", "about:home"];

/** @type {Profile[]} */
let profiles = [];
let lastActive = null;
const activeByWindow = new WeakMap();
let saving = Promise.resolve();

const storeDir = () => PathUtils.join(PathUtils.profileDir, "silver");
const storePath = () => PathUtils.join(storeDir(), "profiles.json");
const isPrivate = win => PrivateBrowsingUtils.isWindowPrivate(win);
const sysPrincipal = () => Services.scriptSecurityManager.getSystemPrincipal();
const notify = (topic, data, subject = null) => Services.obs.notifyObservers(subject, topic, data);
const newId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

function localFile(path) {
  const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  file.initWithPath(path);
  return file;
}

/** Synchronous read. Returns null when the file does not exist. */
function readFileSync(path) {
  const file = localFile(path);
  if (!file.exists()) {
    return null;
  }
  const stream = Cc["@mozilla.org/network/file-input-stream;1"].createInstance(Ci.nsIFileInputStream);
  stream.init(file, -1, 0, 0);
  try {
    return NetUtil.readInputStreamToString(stream, stream.available(), { charset: "UTF-8" });
  } finally {
    stream.close();
  }
}

/** Keeps a corrupt file as profiles.json.bak so nothing is lost. */
function quarantine(path) {
  try {
    // Never overwrite an earlier copy: it may be the only record of which container belongs to whom.
    const name = localFile(path + ".bak").exists() ? `profiles.json.${Date.now()}.bak` : "profiles.json.bak";
    localFile(path).moveTo(null, name);
  } catch (e) {
    console.error("Silver: could not keep corrupt profiles.json as .bak", e);
  }
}

function parseStore(text) {
  const data = JSON.parse(text);
  if (!Array.isArray(data?.profiles) || !data.profiles.length) {
    throw new Error("profiles.json has no profiles");
  }
  for (const p of data.profiles) {
    if (typeof p.id !== "string" || typeof p.name !== "string" || !Number.isInteger(p.containerId)) {
      throw new Error("profiles.json has a bad profile entry");
    }
  }
  return data;
}

/** Serialised writes. Each save snapshots the state now and writes after the previous one. */
function save() {
  const data = {
    version: 1,
    lastActive,
    profiles: profiles.map(p => ({ ...p })),
  };
  saving = saving
    .then(async () => {
      await IOUtils.makeDirectory(storeDir(), { createAncestors: true });
      await IOUtils.writeJSON(storePath(), data, { tmpPath: storePath() + ".tmp" });
    })
    .catch(e => console.error("Silver: could not save profiles", e));
  return saving;
}

/** Tabs in container 0 count as the first profile's. */
function ownerOf(tab) {
  const uc = tab.userContextId ?? 0;
  const owner = uc === 0 ? profiles[0] : profiles.find(p => p.containerId === uc);
  return owner?.id ?? null;
}

function findProfile(id) {
  return profiles.find(p => p.id === id) ?? null;
}

function createContainer(name) {
  const color = CONTAINER_COLORS[profiles.length % CONTAINER_COLORS.length];
  return ContextualIdentityService.create(name, CONTAINER_ICON, color).userContextId;
}

/** Takes a removed profile's tabs out of the "reopen closed tab" lists. */
function forgetClosed(containerId, isFirst) {
  const owned = state => {
    const uc = state?.userContextId ?? 0;
    return uc === containerId || (isFirst && uc === 0);
  };
  try {
    for (const win of Services.wm.getEnumerator("navigator:browser")) {
      if (!win.gBrowser || isPrivate(win)) {
        continue;
      }
      const closed = SessionStore.getClosedTabDataForWindow(win);
      for (let i = closed.length - 1; i >= 0; i--) {
        if (owned(closed[i].state)) {
          SessionStore.forgetClosedTab(win, i);
        }
      }
    }
    const windows = SessionStore.getClosedWindowData();
    for (let i = windows.length - 1; i >= 0; i--) {
      if (windows[i].tabs?.some(owned)) {
        SessionStore.forgetClosedWindow(i);
      }
    }
  } catch (e) {
    console.error("Silver: could not clear closed tabs of a removed profile", e);
  }
}

/** Gecko's clean-up by container skips service workers, so they are unregistered one by one. */
async function removeServiceWorkers(containerId) {
  const swm = Cc["@mozilla.org/serviceworkers/manager;1"].getService(Ci.nsIServiceWorkerManager);
  const all = swm.getAllRegistrations();
  for (let i = 0; i < all.length; i++) {
    const info = all.queryElementAt(i, Ci.nsIServiceWorkerRegistrationInfo);
    if (info.principal.userContextId !== containerId) {
      continue;
    }
    const ok = await new Promise(resolve => {
      const callback = {
        QueryInterface: ChromeUtils.generateQI(["nsIServiceWorkerUnregisterCallback"]),
        unregisterSucceeded: resolve,
        unregisterFailed: () => resolve(false),
      };
      swm.unregister(info.principal, callback, info.scope);
    });
    if (!ok) {
      console.error("Silver: a service worker of a removed profile could not be removed");
    }
  }
}

export const SilverProfiles = {
  /** Loads saved profiles synchronously; creates "Personal" on first run. */
  init() {
    let data = null;
    const path = storePath();
    try {
      const text = readFileSync(path);
      if (text !== null) {
        data = parseStore(text);
      }
    } catch (e) {
      console.error("Silver: profiles.json is corrupt, starting fresh", e);
      quarantine(path);
      data = null;
    }

    profiles = [];
    if (data) {
      profiles = data.profiles.map(({ id, name, icon, color, containerId }) => ({
        id, name, icon, color, containerId,
      }));
      lastActive = profiles.some(p => p.id === data.lastActive) ? data.lastActive : profiles[0].id;
    } else {
      const containerId = createContainer(DEFAULT_PROFILE.name);
      const first = { id: newId(), ...DEFAULT_PROFILE, containerId };
      profiles.push(first);
      lastActive = first.id;
    }
    save();
    AsyncShutdown.profileBeforeChange.addBlocker("Silver profiles", () => saving);
  },

  /** Puts a new window's first page in the active container, before anything loads. */
  prepareWindow(win) {
    const args = win.arguments;
    const profile = findProfile(lastActive) ?? profiles[0];
    if (!args || !profile || isPrivate(win) || args[5]) {
      return;
    }
    // With fewer than three arguments, the first one is a "|" separated list of addresses.
    // Growing the array changes how Firefox reads it, so pass a real list instead.
    if (args.length < 3 && typeof args[0] === "string") {
      args[0] = args[0].split("|");
    }
    args[5] = profile.containerId;
  },

  /** Restores this window's active profile and makes new tabs open in its container. */
  initWindow(win) {
    if (isPrivate(win) || !win.gBrowser) {
      return;
    }
    const gBrowser = win.gBrowser;
    activeByWindow.set(win, lastActive);

    const originalAddTab = gBrowser.addTab;
    gBrowser.addTab = function (uri, options = {}) {
      if (!options.userContextId) {
        const profile = SilverProfiles.active(win);
        if (profile) {
          options = { ...options, userContextId: profile.containerId };
        }
      }
      return originalAddTab.call(gBrowser, uri, options);
    };

    // Replace a lone blank tab in container 0 with one in the active container.
    const tabs = gBrowser.tabs;
    const profile = SilverProfiles.active(win);
    if (tabs.length === 1 && profile && (tabs[0].userContextId ?? 0) === 0) {
      const old = tabs[0];
      const spec = old.linkedBrowser.currentURI.spec;
      if (BLANK_URIS.includes(spec)) {
        gBrowser.addTab(spec, {
          userContextId: profile.containerId,
          triggeringPrincipal: sysPrincipal(),
        });
        gBrowser.removeTab(old, { animate: false });
      }
    }

    // Selecting another profile's tab (from a link, extension or shortcut) switches to that profile.
    gBrowser.tabContainer.addEventListener("TabSelect", () => {
      const owner = ownerOf(gBrowser.selectedTab);
      if (owner && owner !== SilverProfiles.active(win)?.id) {
        SilverProfiles.switchTo(win, owner);
      }
    });

    // Restored windows get their profile back once session data is loaded.
    win.addEventListener(
      "SSWindowRestored",
      () => {
        const saved = SessionStore.getCustomWindowValue(win, "silver-active");
        const id = findProfile(saved) ? saved : lastActive;
        if (id) {
          SilverProfiles.switchTo(win, id);
        }
      },
      { once: true }
    );
  },

  /** @returns {Profile[]} in display order */
  list() {
    return profiles.map(p => ({ ...p }));
  },

  /** @returns {Profile|null} */
  get(id) {
    const p = findProfile(id);
    return p ? { ...p } : null;
  },

  /** @returns {Profile|null} null for private windows */
  active(win) {
    if (!win || isPrivate(win)) {
      return null;
    }
    const id = activeByWindow.get(win) ?? lastActive;
    return SilverProfiles.get(id) ?? SilverProfiles.list()[0] ?? null;
  },

  /** @returns {Profile} also creates the container */
  create({ name, icon, color }) {
    const profile = { id: newId(), name, icon, color, containerId: createContainer(name) };
    profiles.push(profile);
    save();
    notify("silver-profiles-updated", profile.id);
    return { ...profile };
  },

  /** patch may hold name, icon, color */
  update(id, patch) {
    const profile = findProfile(id);
    if (!profile) {
      throw new Error(`no profile ${id}`);
    }
    for (const key of ["name", "icon", "color"]) {
      if (patch[key] !== undefined) {
        profile[key] = patch[key];
      }
    }
    if (patch.name !== undefined) {
      const identity = ContextualIdentityService.getPublicIdentities()
        .find(i => i.userContextId === profile.containerId);
      ContextualIdentityService.update(
        profile.containerId,
        profile.name,
        identity?.icon ?? CONTAINER_ICON,
        identity?.color ?? CONTAINER_COLORS[0]
      );
    }
    save();
    notify("silver-profiles-updated", profile.id);
    return { ...profile };
  },

  /** Closes its tabs, wipes its container's data. Refuses to remove the last one. @returns {Promise<void>} */
  async remove(id) {
    const profile = findProfile(id);
    if (!profile) {
      return;
    }
    if (profiles.length <= 1) {
      throw new Error("Cannot remove the last profile");
    }
    const fallback = profiles.find(p => p.id !== id);

    // Move any window showing this profile to another one first.
    for (const win of Services.wm.getEnumerator("navigator:browser")) {
      if (win.gBrowser && !isPrivate(win) && SilverProfiles.active(win)?.id === id) {
        SilverProfiles.switchTo(win, fallback.id);
      }
    }
    // Then close its tabs in every window.
    for (const win of Services.wm.getEnumerator("navigator:browser")) {
      // Private tabs have no container either, and must not be mistaken for the first profile's.
      if (!win.gBrowser || isPrivate(win)) {
        continue;
      }
      for (const tab of [...win.gBrowser.tabs]) {
        if (ownerOf(tab) === id) {
          win.gBrowser.removeTab(tab, { animate: false });
        }
      }
    }

    forgetClosed(profile.containerId, profiles[0] === profile);
    profiles = profiles.filter(p => p.id !== id);
    if (lastActive === id) {
      lastActive = profiles[0].id;
    }
    try {
      ContextualIdentityService.remove(profile.containerId);
    } catch (e) {
      console.error("Silver: could not remove container", e);
    }
    const failed = await new Promise(resolve =>
      Services.clearData.deleteDataFromOriginAttributesPattern(
        { userContextId: profile.containerId },
        { onDataDeleted: resolve }
      )
    );
    await removeServiceWorkers(profile.containerId);
    if (failed) {
      console.error("Silver: some data of a removed profile could not be deleted", failed);
    }
    await SilverStore.destroy(id);
    await save();
    notify("silver-profiles-updated", id);
  },

  switchTo(win, id) {
    const profile = findProfile(id);
    if (!profile) {
      throw new Error(`no profile ${id}`);
    }
    if (isPrivate(win)) {
      return;
    }
    activeByWindow.set(win, id);
    lastActive = id;
    SessionStore.setCustomWindowValue(win, "silver-active", id);
    save();

    const gBrowser = win.gBrowser;
    let target = gBrowser.tabs
      .filter(t => ownerOf(t) === id)
      .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
    if (!target) {
      target = gBrowser.addTab("about:blank", {
        userContextId: profile.containerId,
        triggeringPrincipal: sysPrincipal(),
      });
    }

    // Select before hiding: the selected tab cannot be hidden.
    if (target.hidden) {
      gBrowser.showTab(target);
    }
    gBrowser.selectedTab = target;
    for (const tab of gBrowser.tabs) {
      if (ownerOf(tab) === id) {
        if (tab.hidden) {
          gBrowser.showTab(tab);
        }
      } else if (!tab.hidden && tab !== gBrowser.selectedTab) {
        gBrowser.hideTab(tab);
      }
    }
    notify("silver-profile-changed", id, win);
  },

  /** Reopens the tab closed last in the active profile. Never another profile's. */
  reopenClosedTab(win) {
    const profile = SilverProfiles.active(win);
    const closed = SessionStore.getClosedTabDataForWindow(win);
    const index = closed.findIndex(({ state }) => {
      const uc = state.userContextId ?? 0;
      return !profile || uc === profile.containerId || (uc === 0 && profiles[0].id === profile.id);
    });
    if (index >= 0) {
      SessionStore.undoCloseTab(win, index);
    }
  },

  containerId(id) {
    return SilverProfiles.get(id)?.containerId ?? 0;
  },

  /** @returns {Profile|null} the profile that owns a tab */
  forTab(tab) {
    if (isPrivate(tab.ownerDocument.defaultView)) {
      return null;
    }
    const id = ownerOf(tab);
    return id ? SilverProfiles.get(id) : null;
  },
};
