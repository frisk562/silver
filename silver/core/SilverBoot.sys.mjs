/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** Entry point from Silver.manifest. Everything else is imported from here. */
let startup;

function getStartup() {
  if (!startup) {
    // Tests run source straight from a checkout, without a rebuild.
    const root = Services.env.get("SILVER_DEV_ROOT");
    if (root) {
      const dir = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
      dir.initWithPath(root);
      Services.io
        .getProtocolHandler("resource")
        .QueryInterface(Ci.nsIResProtocolHandler)
        .setSubstitution("silver", Services.io.newFileURI(dir));
    }
    startup = ChromeUtils.importESModule("resource://silver/core/SilverStartup.sys.mjs").SilverStartup;
  }
  return startup;
}

export const SilverBoot = {
  init: () => getStartup().init(),
  beforeTabs: win => getStartup().beforeTabs(win),
  initWindow: win => getStartup().initWindow(win),
};
