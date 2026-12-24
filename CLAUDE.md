# Silver
Lightweight desktop browser: a Firefox/Gecko fork for macOS and Windows. Read PLAN.md for architecture, interfaces and tasks.

- Build: `python3 tools/silver.py` (fetch, sync, build, assemble). After UI edits: `sync`, `build`, `assemble`. Only the lead runs builds, one at a time.
- Never edit `~/.cache/silver/firefox-*`: `sync` resets it. Change `engine/` or `silver/` instead.
- Artifact builds only. A change to C++/Rust needs the user's approval. Don't set mozconfig flags that differ from the prebuilt engine; use prefs.
- Don't spoof the user agent. Never use Firefox/Mozilla names or logos in anything users see.
- Never read or store passwords. Data must never cross profiles.
- OS-specific code goes only in `silver/platform/`, `engine/launcher/` and `tools/package/`.
- New files get the MPL 2.0 header.
- Marionette sets `navigator.webdriver`, so never use it for Google sign-in checks. Those are done by hand.
- Paths can contain spaces: always quote them.
- Ask the user before creating or pushing to any remote repo.
- Tests: `python3 tests/run.py [files]` runs `tests/app/*.js` inside the built browser using this checkout's `silver/` sources, so no build is needed. From a worktree: `SILVER_APP="$HOME/.cache/silver/Silver.app/Contents/MacOS/silver" python3 tests/run.py <file>`. Read the docstring in `tests/run.py` first.
- `silver/` code loads as `resource://silver/<path>`. `core/SilverStartup.sys.mjs` wires modules together.
- Firefox 162 has no `node.ownerGlobal`: use `node.ownerDocument.defaultView`. `setTimeout` in `.sys.mjs` comes from `resource://gre/modules/Timer.sys.mjs`. Test content actors with `--built`; content processes cannot read sources from a checkout.
