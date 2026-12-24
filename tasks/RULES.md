# Rules for every builder
Implement exactly one task. Read only the files named in the task, plus this one. Edit only the files you own. Follow the given interface; if it cannot work, stop and say why.
Write the named test and run only that test. Never run full builds, never touch the Firefox checkout, never push.
At most about 25 tool calls: if you run low, commit what works and report. Report in under 150 words: what works, what does not, test result, branch. No pasted code.
Commit in your worktree: git add -A && git -c user.name=Silver -c user.email=silver@localhost commit -m "Task N: <what>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"

Run tests: SILVER_APP="$HOME/.cache/silver/Silver.app/Contents/MacOS/silver" python3 tests/run.py tests/app/<yours>.js

# How the interface works
- silver/ui/SilverUI.sys.mjs built the shell already: win.silver.ui = {sidebar, top, viewport, page, bottom, overlay}. Use its helpers el(doc, tag, props, ...children) and addSheet(win, "ui/<yours>/<yours>.css"). Your module exports one object with init(win), called once per browser window after win.silver.tabs exists. Replace the stub, keep the export name.
- Colours: use the --silver-* variables from silver/ui/silver.css, never fixed ones. Both light and dark must work. Look: calm, minimal, 13px text, 8px corners. No Firefox or Mozilla names or logos.
- Page titles, addresses and names come from websites and are untrusted: only textContent or setAttribute, never innerHTML. Never load a javascript: or data: address from stored or typed text.
- Every shortcut and command goes through SilverKeys.register({id, label, default, run(win)}) in core/SilverKeys.sys.mjs. Never listen for shortcuts yourself. Tests run commands with SilverKeys.run(window, id).
- Events: Services.obs topics "silver-tabs-changed" (subject window, data profile id), "silver-profile-changed" (subject window, data new id), "silver-profiles-updated". Compare subject with your window. Remove observers on the window's "unload".
- Private windows: SilverProfiles.active(win) is null and the tab model uses profile id "default". Nothing about a private window may be saved.
- Icon buttons need an aria-label and a title. Everything must work with the keyboard. Respect prefers-reduced-motion.
- The window is an XHTML document with some XUL in it: create elements with el(). Menus: use a XUL menupopup (doc.createXULElement) appended to doc.getElementById("mainPopupSet").
- Firefox 162: no node.ownerGlobal (use node.ownerDocument.defaultView). In .sys.mjs, setTimeout comes from resource://gre/modules/Timer.sys.mjs or win.setTimeout.
- System principal for opening tabs: Services.scriptSecurityManager.getSystemPrincipal(). gBrowser.addTab picks the active profile's container by itself.
- New files get the MPL 2.0 header that the stub already has.
