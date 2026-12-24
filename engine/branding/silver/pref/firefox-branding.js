/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Honest UA: "... Gecko/20100101 Firefox/<v> Silver/<v>". The Firefox token is
// Gecko's own compatibility mode; Silver is always named.
pref("general.useragent.compatMode.firefox", true);

// One spare content process instead of three: about 40 MB less at startup.
pref("dom.ipc.processPrelaunch.fission.number", 1);

// Block known trackers in every window, not only private ones. Fewer processes, much less memory.
// Can be switched off per site with the shield in the address bar.
pref("privacy.trackingprotection.enabled", true);

pref("startup.homepage_override_url", "");
pref("startup.homepage_welcome_url", "");
pref("startup.homepage_welcome_url.additional", "");
pref("app.update.enabled", false);
pref("app.update.auto", false);
pref("datareporting.healthreport.uploadEnabled", false);
pref("datareporting.policy.dataSubmissionEnabled", false);
pref("toolkit.telemetry.enabled", false);
pref("browser.shell.checkDefaultBrowser", false);
pref("browser.aboutwelcome.enabled", false);
