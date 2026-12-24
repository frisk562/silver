/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Records top-level http and https visits into the store of the TAB's profile.
 * One visit per page load: the visit is saved when the load stops, so the title is usually there.
 * SilverStore.addVisit counts every call, so a title that arrives later is not saved again.
 * Private windows record nothing and never open a store.
 */

import { SilverStore } from "resource://silver/core/SilverStore.sys.mjs";
import { SilverProfiles } from "resource://silver/core/SilverProfiles.sys.mjs";

const { PrivateBrowsingUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/PrivateBrowsingUtils.sys.mjs"
);

// Per browser: the page being loaded, and the last URL seen (to tell hash changes apart).
const pending = new WeakMap();
const lastUrl = new WeakMap();

function cleanUrl(spec) {
  try {
    const url = new URL(spec);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null;
    }
    url.username = "";
    url.password = "";
    return url.href;
  } catch {
    return null;
  }
}

function withoutHash(url) {
  const i = url.indexOf("#");
  return i === -1 ? url : url.slice(0, i);
}

function save(browser) {
  const entry = pending.get(browser);
  if (!entry) {
    return;
  }
  pending.delete(browser);
  const title = browser.contentTitle ?? "";
  SilverStore.for(entry.profileId)
    .addVisit({ url: entry.url, title, time: entry.time })
    .catch(e => console.error("Silver: could not save visit", e));
}

export const SilverRecorder = {
  /** Called from SilverLibrary.init(win). Does nothing for private windows. */
  init(win) {
    if (PrivateBrowsingUtils.isWindowPrivate(win)) {
      return;
    }
    const gBrowser = win.gBrowser;
    const listener = {
      onLocationChange(browser, webProgress, _request, location, flags) {
        if (!webProgress.isTopLevel) {
          return;
        }
        const tab = gBrowser.getTabForBrowser(browser);
        const sameDocument = !!(flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT);
        const url = location ? cleanUrl(location.spec) : null;
        const previous = lastUrl.get(browser) ?? null;
        if (url === null) {
          save(browser);
          lastUrl.delete(browser);
          return;
        }
        if (sameDocument && previous !== null && withoutHash(previous) === withoutHash(url)) {
          // Only the #hash changed: not a new visit.
          lastUrl.set(browser, url);
          return;
        }
        save(browser);
        lastUrl.set(browser, url);
        const errorPage = !!(flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_ERROR_PAGE);
        const reload = Ci.nsIWebProgressListener.LOCATION_CHANGE_RELOAD !== undefined &&
          !!(flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_RELOAD);
        // Restored, not yet loaded tabs show the old page again: that is not a visit.
        if (!tab || errorPage || reload || tab.hasAttribute("pending")) {
          return;
        }
        const profile = SilverProfiles.forTab(tab);
        if (!profile) {
          return;
        }
        pending.set(browser, { url, profileId: profile.id, time: Date.now() });
        if (sameDocument) {
          save(browser);
        }
      },
      onStateChange(browser, webProgress, _request, stateFlags) {
        if (!webProgress.isTopLevel) {
          return;
        }
        const stop = Ci.nsIWebProgressListener.STATE_STOP;
        const network = Ci.nsIWebProgressListener.STATE_IS_NETWORK;
        if (stateFlags & stop && stateFlags & network) {
          save(browser);
        }
      },
    };
    const onTabClose = event => save(event.target.linkedBrowser);
    gBrowser.addTabsProgressListener(listener);
    gBrowser.tabContainer.addEventListener("TabClose", onTabClose);
    win.addEventListener("unload", () => {
      gBrowser.removeTabsProgressListener(listener);
      gBrowser.tabContainer.removeEventListener("TabClose", onTabClose);
      for (const tab of gBrowser.tabs) {
        save(tab.linkedBrowser);
      }
    }, { once: true });
  },
};
