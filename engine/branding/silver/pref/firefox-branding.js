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
// Never ask Mozilla for updates: they would be Firefox, not Silver.
pref("app.update.checkInstallTime", false);
pref("app.update.url", "");
pref("datareporting.healthreport.uploadEnabled", false);
pref("datareporting.policy.dataSubmissionEnabled", false);
pref("toolkit.telemetry.enabled", false);
pref("browser.shell.checkDefaultBrowser", false);
pref("browser.aboutwelcome.enabled", false);

// Silver draws its own sidebar. Firefox's vertical mode removes the horizontal tab strip and moves the
// window buttons to the address bar row; ui/silver.css hides Firefox's own strip.
pref("sidebar.revamp", true);
pref("sidebar.verticalTabs", true);
pref("sidebar.verticalTabs.dragToPinPromo.dismissed", true);

// Restore the last session, but load each tab only when it is first opened.
pref("browser.startup.page", 3);
pref("browser.sessionstore.restore_on_demand", true);
pref("browser.sessionstore.restore_pinned_tabs_on_demand", true);

// Closing the last tab leaves an empty one instead of closing the window, which may hold other profiles' tabs.
pref("browser.tabs.closeWindowWithLastTab", false);

// Profiles are containers. These stores are not split by container, so they must stay off,
// or one profile would see another's data. Silver keeps its own history and bookmarks.
pref("permissions.isolateBy.userContext", true);
pref("privacy.userContext.enabled", true);
pref("privacy.userContext.ui.enabled", false);
pref("signon.rememberSignons", false);
pref("signon.autofillForms", false);
pref("browser.formfill.enable", false);
pref("extensions.formautofill.addresses.enabled", false);
pref("extensions.formautofill.creditCards.enabled", false);
pref("places.history.enabled", false);
// The address bar's own suggestions know no profiles. The command palette replaces them.
pref("browser.urlbar.suggest.history", false);
pref("browser.urlbar.suggest.bookmark", false);
pref("browser.urlbar.suggest.openpage", false);
pref("browser.urlbar.suggest.topsites", false);
pref("browser.urlbar.suggest.recentsearches", false);

// Google is the default search. No sponsored entries, promotions or Firefox accounts.
pref("browser.newtabpage.enabled", false);
pref("browser.startup.homepage", "about:blank");
pref("browser.topsites.contile.enabled", false);
pref("browser.urlbar.suggest.quicksuggest.sponsored", false);
pref("browser.newtabpage.activity-stream.showSponsoredTopSites", false);
pref("identity.fxaccounts.enabled", false);
pref("browser.ml.chat.enabled", false);
