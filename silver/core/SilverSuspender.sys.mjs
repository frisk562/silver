/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Unloads background tabs with gBrowser.discardBrowser.
 * Pref "silver.suspend.minutes" (default 10, 0 = off).
 * Tabs of a profile that has been out of view for "silver.suspend.profileSeconds" (default 60) go too.
 * Never unloads by itself: selected, already unloaded, playing audio, in a call (camera, microphone or
 * screen sharing), attribute "silver-keep-awake", or with unsaved form input.
 */

import { SilverProfiles } from "resource://silver/core/SilverProfiles.sys.mjs";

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
    // Swiping through profiles must not unload anything, so a profile first has to stay out of view for a while.
    let grace = 0;
    const onSwitch = subject => {
      if (subject !== win) {
        return;
      }
      win.clearTimeout(grace);
      const seconds = Services.prefs.getIntPref("silver.suspend.profileSeconds", 60);
      if (seconds > 0) {
        grace = win.setTimeout(() => SilverSuspender.suspendInactiveProfiles(win), seconds * 1000);
      }
    };
    Services.obs.addObserver(onSwitch, "silver-profile-changed");
    win.addEventListener(
      "unload",
      () => {
        Services.obs.removeObserver(onSwitch, "silver-profile-changed");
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

  /**
   * Unloads a tab because the user asked. "Keep awake" does not count then, and a selected tab first hands
   * over to another one. With audio, a call or unsaved input it refuses, so the caller can ask, unless force is set.
   * @returns {Promise<{ok: boolean, reason: string}>} reason as in canSuspend
   */
  async unload(tab, { force = false } = {}) {
    const gBrowser = tab.ownerDocument.defaultView.gBrowser;
    if (tab.hasAttribute("pending") || !tab.linkedPanel) {
      return { ok: false, reason: "discarded" };
    }
    if (!force) {
      const reason = isPlayingAudio(tab) ? "audio" : inCall(tab) ? "call" : (await hasUnsavedInput(tab)) ? "form" : "";
      if (reason) {
        return { ok: false, reason };
      }
    }
    if (tab.selected) {
      const next = gBrowser.visibleTabs
        .filter(t => t !== tab && t.linkedPanel && !t.hasAttribute("pending") && t.userContextId === tab.userContextId)
        .sort((a, b) => b.lastAccessed - a.lastAccessed)[0];
      gBrowser.selectedTab =
        next ??
        gBrowser.addTab("about:blank", {
          userContextId: tab.userContextId,
          triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
        });
    }
    await gBrowser.prepareDiscardBrowser(tab);
    if (tab.selected || tab.closing) {
      return { ok: false, reason: "selected" };
    }
    gBrowser.discardBrowser(tab, true);
    const ok = tab.hasAttribute("pending") || !tab.linkedPanel;
    return { ok, reason: ok ? "" : "refused" };
  },

  /** Unloads the tabs of every profile this window is not showing, with the usual exceptions. */
  async suspendInactiveProfiles(win) {
    for (const tab of [...win.gBrowser.tabs]) {
      const active = SilverProfiles.active(win)?.id;
      const owner = SilverProfiles.forTab(tab)?.id;
      if (!active || !owner || owner === active) {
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
