# Silver: plan

Status: **Wave 2 merged; waiting for the three systems, the reviewer, the benchmark and a trackpad check.** Google sign-in works (tested by hand).

## Engine decision: Firefox/Gecko fork, artifact builds
Pinned to Firefox 162.0.2 (`engine/version.json`). No reason found to choose another engine, unless the sign-in test fails.

Checked on this Mac (Apple M5):

| Question | Result |
|---|---|
| Does an artifact build with our branding work? | Yes. First build 73 s, later ones about 14 s, no C++ compile |
| Can Silver have its own identity on a prebuilt engine? | Yes. Mozilla's name is compiled in, so a small launcher passes our `application.ini`. Profile data goes to `Application Support/Silver` |
| User agent | `… Gecko/20100101 Firefox/162.0 Silver/162.0.2`: Gecko's own compatibility format, and it names Silver |
| Are cookies isolated between containers? | Yes, for cookies: same container got the cookie back, the other got none. Other storage is tested in wave 2 |
| Can a background tab be unloaded from UI code? | Yes (`gBrowser.discardBrowser`) |
| Can you sign in to Google? | Yes, tested by hand on macOS |
| Can UI code follow a trackpad swipe? | Likely. Gecko sends `MozSwipeGesture*` events to UI code, and Zen uses them on its sidebar. **Not tried here yet** |
| Windows | Builds and runs in CI. Never tried by a person yet |

Zen itself patches about 80 native files. We need none so far. If the swipe needs different snap thresholds than Gecko's fixed 25 %, that is a small native patch and would end artifact builds, so we would discuss it first.

## Architecture
```
engine/     version pin, mozconfig, branding, app identity, launchers, patches/ (numbered, minimal)
silver/     our UI and logic, copied into the Firefox checkout at build time
  core/     profiles, store, tab model, suspender, search   (.sys.mjs, no UI)
  ui/       sidebar, swipe, palette, profile switcher, panels
  platform/ mac.mjs, win.mjs: the only place for OS-specific UI code
tools/      silver.py (build driver), packaging, benchmark
tests/      unit/ and app/ (drives the real browser through Marionette)
```
Firefox source, toolchains and build output live in `~/.cache/silver`, never in the repo.

**Kept from Firefox:** tab engine, toolbar with address bar (its security indicators and permission prompts matter), find in page, downloads, private windows, session restore.
**Ours:** sidebar, profiles, swipe, command palette, history and bookmarks store, tab suspension.

### Profiles
- A Silver profile is a Gecko *container*, all in one process group. Separate Gecko profiles would mean a separate browser per profile: more memory, and no swiping within a window.
- Containers split cookies, storage and cache, but **not** history, bookmarks, saved passwords, form history or permissions. So:
  - history and bookmarks go in one SQLite file per profile, and Firefox's own history is switched off
  - permissions are split using Gecko's per-container setting
  - Firefox's password manager and form history are **off**, because they would leak between profiles
- Google account: a new profile opens Google's own sign-in page in its container. The first account signed in there is the default for Gmail, Drive, Calendar and Search. Silver never sees the password.

## Interfaces
Fixed before wave 1. Events go through `Services.obs` with the topics shown.
```js
SilverProfiles: list() get(id) active(win) create({name,icon,color}) update(id,patch) remove(id)
  switchTo(win,id) containerId(id)                      // "silver-profile-changed" | "silver-profiles-updated"
SilverStore.for(profileId): addVisit({url,title,time}) searchHistory(q,limit) recentHistory(limit) clearHistory(range)
  bookmarks() addBookmark({url,title,folderId}) updateBookmark(id,patch) removeBookmark(id) searchBookmarks(q,limit)
SilverTabs(win): tree(profileId) pin(tab,bool) move(tab,{folderId,index}) createFolder({name,index})
  updateFolder(id,patch) removeFolder(id) setKeepAwake(tab,bool)       // "silver-tabs-changed"
SilverSuspender: start(win) suspend(tab) canSuspend(tab) -> {ok,reason} onProfileInactive(profileId)
SilverSuspender.unload(tab,{force}) -> {ok,reason}                     // by hand; see "Feature requests"
SilverKeys: register({id,label,default,run}) list() set(id,keys) -> {ok,conflict} reset(id)   // "silver-keys-changed"
SilverSearch.query(win,text) -> [{kind:"tab"|"history"|"bookmark"|"google",title,url,score,tab?}]
Platform: accelKey, titlebarButtons(win), windowClasses(win)           // mac.mjs and win.mjs export the same names
```

## Waves (15 subagents in total)
I first add the `silver/` mount, interface stubs and test runner. Every task owns only the files listed, plus its own test.

**Wave 1: foundations (7 agents)**
| # | Task | Owns | Proof |
|---|---|---|---|
| 1 | Profiles and containers | core/SilverProfiles | create, switch, remove, survive restart |
| 2 | Per-profile store | core/SilverStore | two profiles never see each other's rows |
| 3 | Tab model: pins, folders, order | core/SilverTabs | order survives session restore |
| 4 | Suspender and unsaved-form detection | core/SilverSuspender, actors/ | one test per exception |
| 5 | GitHub Actions, Mac and Windows | .github/ | workflow passes on both |
| 6 | Windows launcher and installer; .dmg | engine/launcher, tools/package | installs and starts in CI |
| 7 | Memory benchmark | tools/bench | sums the process tree correctly |

**Wave 2: interface (8 agents)**
| # | Task | Owns | Proof |
|---|---|---|---|
| 8 | Sidebar with drag to reorder; "Unload tab" in the tab menu; quiet marker on unloaded tabs | ui/sidebar | drag changes the model order; marker appears on unload and goes when the tab reloads |
| 9 | Swipe, Shift+scroll, snapping | ui/swipe | synthetic gestures; no back/forward or scroll |
| 10 | Search and command palette | core/SilverSearch, ui/palette | ranks all four sources |
| 11 | Profile icons, editor, Google onboarding | ui/profiles | opens sign-in in the right container |
| 12 | History recording, history/bookmark panels, address bar suggestions | ui/library | private windows record nothing |
| 13 | Shortcuts, editable in settings, and native window style | platform/, core/SilverKeys, ui/keys | shortcut table per OS; a changed shortcut works at once and after restart |
| 14 | Tester: profile leak suite | tests/app/leaks | cookies, localStorage, IndexedDB, cache, service workers, permissions, history |
| 15 | Reviewer, after merge | nothing (read-only) | findings that I fix |

**Then:** I run the full must-have check and benchmark, and hand you the Windows checklist. Nice-to-haves (split view, auto-archive, ad blocking, extensions) follow only if you say so, and would go past 15 agents or be done by me.

## Feature requests (owner's dev doc, read 2026-12-24)
The doc is still growing: the lead rereads it before writing the briefs of each wave.

**Custom keybinds: wave 2, task 13.** Every shortcut (history, new tab and so on) can be changed in settings. All shortcuts go through `SilverKeys`, so nothing hard-codes its own. It warns about clashes and can reset to the defaults. Quick Access uses it for its per-site shortcuts.

**Manual unloading: wave 2, task 8; the lead adds `unload` to the suspender first.**
- Any tab can be unloaded by hand. Unloaded tabs, by hand or automatic, reload when selected and carry a small, quiet marker.
- Today `suspend(tab)` refuses the selected tab and every exception. By hand, the selected tab first hands over to a neighbour, and "keep awake" is ignored. With audio, a call or unsaved input, Silver asks before unloading.

**Quick Access: wave 3, after sidebar and profiles exist.** Small floating panels inside the window for sites in constant use. Before any code: check the finished sidebar, profiles and suspension, show a short plan with conflicts, then **stop for approval**. Same subagent workflow.
- *Sidebar:* row of icons, movable to top or bottom, or hidden (shortcuts only). Add by URL, by "Add current site to Quick Access" or by dragging a tab in. Rename, reorder, edit, remove, change icon. Click opens, click again hides. A customizable shortcut per site.
- *Panel:* floats above the page, never an OS window (not in Dock, taskbar or app switcher). Drag by title bar, resize from every edge and corner, always inside the window, also when that shrinks. Size and position remembered per site, across restarts. Buttons: back, reload, open as full tab, pin, hide. Unpinned panels hide on an outside click or Esc, unless the site uses Esc; pinned ones stay. One panel at a time, with a setting for several. Real browser views, not iframes. Popups, sign-in windows, downloads, uploads, copy/paste and permission prompts work.
- *Always active:* loaded in the background after launch, one at a time. Hiding never reloads, suspends or unloads. Exempt from every suspension and memory rule, also on profile switch. After a crash: one automatic reload, then a retry button. One live copy across windows, which moves to the window where it is opened. Memory per site in settings, a warning above 5 sites, never unloaded automatically.
- *Profiles:* each profile has its own list, logins and default Google account. Optional "Show in all profiles" per site: one live copy, signed in through the profile that added it, and the UI says so.
- *Tests:* type an equation in Desmos, hide, wait past the suspension time, switch profiles and back, reopen: equation still there, no reload. Resizing, dragging, window limits, saved positions and login separation on macOS and Windows. Memory with 0, 3 and 5 sites, separate from the tab benchmark.

*Conflicts seen so far, from the code (to be checked again before the wave 3 plan):*
1. The suspender only walks `gBrowser.tabs`. Panels that are not tabs are exempt by design, but Firefox ties permission prompts, popups and crash handling to tabs, so those need their own wiring. Largest risk; prototype it first.
2. Moving a live page between windows needs Gecko's browser swap. It cannot cross between normal and private windows.
3. "Show in all profiles" shows one profile's login inside another. Cookies stay in the owner's container, and links opened from the panel must open in the owner's profile.
4. Always-loaded sites work against the memory goal, and Silver is already heavy with few tabs.
5. The 15 agents are used up after wave 2. Wave 3 needs more, or the lead builds it.

## Wave 1 results
- All seven modules merged. Tests: base, profiles, routes (every way to open a tab or window), store, suspender, tabs.
- Found and fixed in review: the uninstaller could have deleted a folder the user picked; "open link in new window" left the active profile.
- `tests/app/suspender.js` skips the audio part, with a note, on machines without a sound device (GitHub's Windows machines).

Memory on an Apple M5, one run each (`docs/bench/`), total MB. Silver blocks known trackers by default; Chrome does not.

| Tabs | Silver | Chrome 159 |
|---|---|---|
| 1 | 965 | 345 |
| 10 | 1,398 | 958 |
| 30, loaded | **3,680** | 4,288 |
| 30, after 12 idle minutes | **1,030** | 4,110 |

Without tracker blocking, 30 loaded tabs took 5,797 MB. The two browsers ran about an hour apart, and pages and ads change, so repeat both together before quoting this.
Silver is much heavier than Chrome with few tabs open. Not solved.

## Benchmark rules
Same pages, 1/10/30 tabs, clean profiles, total memory of the whole process tree. Two numbers for each: **all tabs loaded**, and **after 12 idle minutes** when Silver has suspended tabs. "Less than Chrome at 30 tabs" will be reported for both, because only the second benefits from suspension. Chrome keeps its default settings.

## Known limits
- **Security updates are on us.** Firefox ships a new version about every four weeks; each one needs a version bump and rebuild. There is no auto-update.
- **No phishing and malware warnings** until we add our own Google Safe Browsing key.
- **No saved passwords** in version 1 (see Profiles). A password manager extension would be the way.
- Some DRM video (Netflix and similar) may not play, since that needs a licence for the browser.
- Unsigned apps trigger warnings: Gatekeeper on macOS, SmartScreen on Windows.
- Intel Mac and Apple Silicon ship as two .dmg files. Intel is tested in CI only.

## Licences
- Firefox and Zen are MPL 2.0: reuse is fine if those files stay MPL 2.0 with their headers, and we publish the source of changed files with any release. No Zen code is used so far. New Silver files are MPL 2.0 too.
- Mozilla's names and logos are trademarks and not covered by that licence. Name and icons are our own; the Nightly icon set is removed by patch. On Windows the downloaded .exe still carries Firefox's icon and version text, so task 6 must replace both.

## Needed from you
1. During wave 2: a trackpad check of the swipe, since I can only fake gestures.
2. Before wave 3: approval of the Quick Access plan, including how many extra agents it may use.
3. At the end: a checklist run on Windows 10/11, including a real precision touchpad.
