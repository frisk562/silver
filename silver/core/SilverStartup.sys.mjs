/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** Owned by the lead. Wires modules together; modules never import this. */
import { SilverProfiles } from "resource://silver/core/SilverProfiles.sys.mjs";
import { SilverSuspender } from "resource://silver/core/SilverSuspender.sys.mjs";
import { SilverTabs } from "resource://silver/core/SilverTabs.sys.mjs";
import { SilverUI } from "resource://silver/ui/SilverUI.sys.mjs";
import { Platform } from "resource://silver/platform/Platform.sys.mjs";
import { SilverKeysUI } from "resource://silver/ui/keys/SilverKeysUI.sys.mjs";
import { SilverSidebar } from "resource://silver/ui/sidebar/SilverSidebar.sys.mjs";
import { SilverProfileBar } from "resource://silver/ui/profiles/SilverProfileBar.sys.mjs";
import { SilverSwipe } from "resource://silver/ui/swipe/SilverSwipe.sys.mjs";
import { SilverLibrary } from "resource://silver/ui/library/SilverLibrary.sys.mjs";
import { SilverPalette } from "resource://silver/ui/palette/SilverPalette.sys.mjs";

const UI_MODULES = { SilverUI, Platform, SilverKeysUI, SilverSidebar, SilverProfileBar, SilverSwipe, SilverLibrary, SilverPalette };

const run = (name, fn) => {
  try {
    fn();
  } catch (e) {
    console.error(`Silver: ${name} failed`, e);
  }
};

export const SilverStartup = {
  init() {
    run("profiles", () => SilverProfiles.init());
  },
  /** Runs before the window creates its first tab. */
  beforeTabs(win) {
    run("profile container", () => SilverProfiles.prepareWindow(win));
  },
  initWindow(win) {
    const { document } = win;
    if (document.documentElement.getAttribute("windowtype") !== "navigator:browser" || win.silver) {
      return;
    }
    win.silver = {};
    run("profiles window", () => SilverProfiles.initWindow(win));
    run("tabs", () => (win.silver.tabs = SilverTabs.for(win)));
    run("suspender", () => SilverSuspender.start(win));
    for (const [name, module] of Object.entries(UI_MODULES)) {
      run(name, () => module.init(win));
    }
    run("top buttons", () => SilverUI.addTopButtons(win));
  },
};
