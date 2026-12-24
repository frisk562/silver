/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Unloads background tabs with gBrowser.discardBrowser.
 * Pref "silver.suspend.minutes" (default 10, 0 = off).
 * Never unloads: selected, already unloaded, playing audio, in a call (camera, microphone or
 * screen sharing), attribute "silver-keep-awake", or with unsaved form input.
 */

const { setTimeout, clearTimeout } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");

const CHECK_MS = 60 * 1000;
const DIRTY_TIMEOUT_MS = 2000;
const timers = new WeakMap();

// Registered once, when this module is first loaded in the browser process.
let actorRegistered = false;
function registerActor() {
  if (actorRegistered) {
    return;
  }
  actorRegistered = true;
  ChromeUtils.registerWindowActor("SilverForm", {
    parent: { esModuleURI: "resource://silver/actors/SilverFormParent.sys.mjs" },
    child: {
      esModuleURI: "resource://silver/actors/SilverFormChild.sys.mjs",
      events: {
        input: { capture: true, mozSystemGroup: true },
        submit: { capture: true, mozSystemGroup: true },
      },
    },
    allFrames: true,
    safeForUntrustedWebProcess: true,
  });
}
registerActor();

/** Resolves to `fallback` if the promise rejects or takes longer than ms. */
function withTimeout(promise, ms, fallback) {
  let timer;
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([promise.catch(() => fallback), timeout]).finally(() => clearTimeout(timer));
}

/** about:blank and about:srcdoc can host rich text editors. */
function isEditableAbout(uri) {
  return uri?.spec === "about:blank" || uri?.spec === "about:srcdoc";
}

/** Asks every frame of the tab whether it holds unsaved input. Failing to answer counts as dirty. */
async function hasUnsavedInput(tab) {
  const bc = tab.linkedBrowser?.browsingContext;
  if (!bc) {
    return false;
  }
  // Other about: and chrome: pages have no actor and count as clean. The top page is one of them when
  // the tab shows such a page; about:blank and about:srcdoc frames can hold editors, so they are checked.
  const topScheme = bc.currentWindowGlobal?.documentURI?.scheme;
  const topSkipped = topScheme === "about" || topScheme === "chrome";
  const queries = [];
  for (const sub of bc.getAllBrowsingContextsInSubtree()) {
    const wg = sub.currentWindowGlobal;
    if (!wg) {
      continue;
    }
    const scheme = wg.documentURI?.scheme;
    const skipped = scheme === "chrome" || (scheme === "about" && !isEditableAbout(wg.documentURI));
    if (skipped) {
      continue;
    }
    let actor;
    try {
      actor = wg.getActor("SilverForm");
    } catch {
      // No actor: clean only when the whole tab is a skipped page, otherwise fail safe.
      if (!topSkipped) {
        queries.push(Promise.resolve(true));
      }
      continue;
    }
    queries.push(withTimeout(actor.sendQuery("dirty"), DIRTY_TIMEOUT_MS, true));
  }
  const answers = await Promise.all(queries);
  return answers.some(Boolean);
}

function isPlayingAudio(tab) {
  return (
    tab.soundPlaying === true ||
    tab.hasAttribute("soundplaying") ||
    tab.linkedBrowser?.audioPlaybackStarted === true
  );
}

/** Camera, microphone or screen sharing active in the tab. */
function inCall(tab) {
  if (tab._sharingState?.webRTC?.sharing) {
    return true;
  }
  const bc = tab.linkedBrowser?.browsingContext;
  for (const sub of bc?.getAllBrowsingContextsInSubtree() ?? []) {
    if (sub.currentWindowGlobal?.hasActivePeerConnections?.()) {
      return true;
    }
  }
  try {
    const { webrtcUI } = ChromeUtils.importESModule("resource:///modules/webrtcUI.sys.mjs");
    const state = bc && webrtcUI.getCombinedStateForBrowser?.(bc);
    if (state && (state.camera || state.microphone || state.screen)) {
      return true;
    }
  } catch {
    // webrtcUI is not available: the tab sharing state above is the only signal.
  }
  return false;
}

export const SilverSuspender = {
  start(win) {
    if (timers.has(win)) {
      return;
    }
    const id = win.setInterval(() => {
      SilverSuspender.check(win).catch(e => console.error("Silver: suspend check failed", e));
    }, CHECK_MS);
    timers.set(win, id);
    win.addEventListener(
      "unload",
      () => {
        win.clearInterval(id);
        timers.delete(win);
      },
      { once: true }
    );
  },

  /** One round: suspends every tab idle longer than the pref limit. */
  async check(win, now = Date.now()) {
    const minutes = Services.prefs.getIntPref("silver.suspend.minutes", 10);
    if (minutes <= 0) {
      return;
    }
    for (const tab of [...win.gBrowser.tabs]) {
      if (!(now - tab.lastAccessed > minutes * 60 * 1000)) {
        continue;
      }
      try {
        await SilverSuspender.suspend(tab);
      } catch (e) {
        console.error("Silver: suspend failed", e);
      }
    }
  },

  /** @returns {Promise<{ok: boolean, reason: string}>} reason: "" | "selected" | "discarded" | "audio" | "call" | "keep-awake" | "form" */
  async canSuspend(tab) {
    if (tab.selected) {
      return { ok: false, reason: "selected" };
    }
    if (tab.hasAttribute("pending") || !tab.linkedPanel) {
      return { ok: false, reason: "discarded" };
    }
    if (tab.hasAttribute("silver-keep-awake")) {
      return { ok: false, reason: "keep-awake" };
    }
    if (isPlayingAudio(tab)) {
      return { ok: false, reason: "audio" };
    }
    if (inCall(tab)) {
      return { ok: false, reason: "call" };
    }
    if (await hasUnsavedInput(tab)) {
      return { ok: false, reason: "form" };
    }
    return { ok: true, reason: "" };
  },

  /** @returns {Promise<boolean>} true if it was unloaded */
  async suspend(tab) {
    const gBrowser = tab.ownerDocument.defaultView.gBrowser;
    const { ok } = await SilverSuspender.canSuspend(tab);
    if (!ok) {
      return false;
    }
    await gBrowser.prepareDiscardBrowser(tab);
    // Input or audio may have started while preparing, so run every check again.
    if (!(await SilverSuspender.canSuspend(tab)).ok) {
      return false;
    }
    gBrowser.discardBrowser(tab);
    return tab.hasAttribute("pending") || !tab.linkedPanel;
  },

  /** Unloads every tab of that container, with the same exceptions. */
  async onProfileInactive(win, containerId) {
    for (const tab of [...win.gBrowser.tabs]) {
      if (tab.userContextId !== containerId) {
        continue;
      }
      try {
        await SilverSuspender.suspend(tab);
      } catch (e) {
        console.error("Silver: suspend failed", e);
      }
    }
  },
};
