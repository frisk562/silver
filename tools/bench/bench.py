#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Memory benchmark: Silver against Google Chrome, total private memory of each browser's whole process tree.

    python3 tools/bench/bench.py [--tabs 1,10,30] [--browsers silver,chrome] [--idle-minutes 12]
                                 [--settle 30] [--runs 1] [--page-timeout 45] [--json out.json]

Silver is started from tests/run.py's Browser (headed, built UI). Its path comes from SILVER_APP, the same
variable tests/run.py uses, or dist/ in this checkout. Chrome is found in its standard install location.

Growth mode: one browser per run and profile. The first N pages of pages.txt are opened for each N in --tabs
(1, then 10, then 30), so the browser grows. Each count is measured as "loaded" after --settle seconds.
After the largest count, the browser idles for --idle-minutes and is measured again as "idle". Silver
suspends background tabs after 10 minutes, checking once a minute, so "idle" only shows the full benefit from about 12 minutes.

Each browser gets a fresh temporary profile. Marionette's own test settings are switched off, so Silver runs with
the defaults people get, including tracker blocking. Only processes this script started are ever closed.
"""
import argparse
import datetime
import json
import os
import platform
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT / "tests"))
import memory  # noqa: E402
from run import APP, PREFS, Browser  # noqa: E402  (tests/run.py)

SYSTEM = platform.system()

# Runs in Silver's chrome context. Arguments: url, timeout in ms. Returns "loaded" or "timeout".
OPEN_JS = """
const [url, timeoutMs] = arguments;
const done = arguments[arguments.length - 1];
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const t = gBrowser.addTab(url, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
  gBrowser.selectedTab = t; // the DevTools call used for Chrome brings new tabs to the front too
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await sleep(250);
    const spec = t.linkedBrowser.currentURI.spec;
    if (Date.now() - start > 1000 && !t.hasAttribute("busy") && spec !== "about:blank" && spec !== "") {
      return "loaded";
    }
  }
  return "timeout";
})().then(v => done(v), e => done("error: " + e));
"""

# Returns how many tabs are open, and how many of them are unloaded ("pending").
INFO_JS = """
const done = arguments[arguments.length - 1];
const tabs = Array.from(gBrowser.tabs).filter(t => t.linkedBrowser.currentURI.spec !== "about:blank");
done({ open: tabs.length, pending: tabs.filter(t => t.hasAttribute("pending")).length });
"""


def kill_pid(pid):
    try:
        if SYSTEM == "Windows":
            subprocess.run(["taskkill", "/F", "/PID", str(pid)], capture_output=True)
        else:
            os.kill(pid, signal.SIGKILL)
    except OSError:
        pass


def close_leftovers(seen, marker):
    """Kill processes from this run that outlived a graceful quit. Only pids we saw in our tree are considered,
    and only if their command line still carries our marker (the profile path or the app bundle)."""
    procs = memory._processes()
    for pid in seen:
        if pid in procs and (marker is None or marker in procs[pid][1]):
            kill_pid(pid)


def app_version(exe_path):
    exe = Path(exe_path)
    candidates = [exe.parents[1] / "Resources" / "application.ini", exe.parent / "application.ini"]
    for ini in candidates:
        if ini.exists():
            for line in ini.read_text(errors="replace").splitlines():
                if line.startswith("Version="):
                    return line.split("=", 1)[1].strip()
    return "unknown"


class SilverDriver:
    name = "silver"
    prefs = {}  # from --pref, to try out settings

    def __init__(self):
        self.profile = tempfile.mkdtemp(prefix="silver-bench-")
        (Path(self.profile) / "user.js").write_text(
            "".join(f"user_pref({json.dumps(k)}, {json.dumps(v)});\n" for k, v in {**PREFS, "remote.prefs.recommended": False, **self.prefs}.items()))
        self.version = app_version(APP)
        self.browser = Browser(self.profile, headed=True, built=True)
        self.pid = self.browser.proc.pid
        self.bundle = APP.split(".app/")[0] + ".app" if ".app/" in APP else None
        self.seen = set()

    def match(self, pid, ppid, command):
        # Helpers adopted by launchd (ppid 1) that run from this app bundle and started after our browser
        if self.bundle and ppid == 1 and command.startswith(self.bundle) and pid > self.pid:
            return True
        return False

    def marker(self):
        return self.bundle

    def open(self, url, timeout_s):
        return self.browser.run(OPEN_JS, url, int(timeout_s * 1000))

    def info(self):
        return self.browser.run(INFO_JS)

    def close(self):
        try:
            self.browser.quit()
        except Exception:
            pass
        close_leftovers(self.seen, self.marker())
        shutil.rmtree(self.profile, ignore_errors=True)


def find_chrome():
    if SYSTEM == "Darwin":
        candidates = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
    elif SYSTEM == "Windows":
        candidates = [os.path.join(os.environ.get(v, ""), "Google", "Chrome", "Application", "chrome.exe")
                      for v in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA")]
    else:
        candidates = [shutil.which("google-chrome") or "", shutil.which("chromium") or ""]
    for c in candidates:
        if c and os.path.exists(c):
            return c
    raise SystemExit("Google Chrome was not found in its standard install location")


class ChromeDriver:
    name = "chrome"

    def __init__(self):
        exe = find_chrome()
        self.profile = tempfile.mkdtemp(prefix="silver-bench-chrome-")
        self.proc = subprocess.Popen(
            [exe, f"--user-data-dir={self.profile}", "--remote-debugging-port=0",
             "--no-first-run", "--no-default-browser-check", "about:blank"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.pid = self.proc.pid
        self.seen = set()
        port_file = Path(self.profile) / "DevToolsActivePort"
        end = time.time() + 60
        while not (port_file.exists() and port_file.read_text().strip()):
            if time.time() > end or self.proc.poll() is not None:
                raise RuntimeError("Chrome did not start")
            time.sleep(0.2)
        self.port = int(port_file.read_text().split()[0])
        self.version = self._request("GET", "/json/version")["Browser"]

    def _request(self, method, path):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", method=method)
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read() or b"null")

    def match(self, pid, ppid, command):
        return f"--user-data-dir={self.profile}" in command

    def marker(self):
        return f"--user-data-dir={self.profile}"

    def open(self, url, timeout_s):
        target = self._request("PUT", "/json/new?" + urllib.parse.quote(url, safe=":/?=&%#"))
        start = time.time()
        while time.time() - start < timeout_s:
            time.sleep(0.5)
            for entry in self._request("GET", "/json/list"):
                if entry.get("id") != target.get("id") or entry.get("type") != "page":
                    continue
                title = entry.get("title", "")
                if title and title != url and not title.startswith("about:") and time.time() - start > 1:
                    return "loaded"
        return "timeout"

    def info(self):
        pages = [e for e in self._request("GET", "/json/list") if e.get("type") == "page"]
        return {"open": len(pages), "pending": None}

    def close(self):
        # Ask Chrome to close: SIGTERM on macOS, taskkill without /F (WM_CLOSE) on Windows
        try:
            if SYSTEM == "Windows":
                subprocess.run(["taskkill", "/PID", str(self.pid), "/T"], capture_output=True, timeout=30)
            else:
                self.proc.terminate()
            self.proc.wait(20)
        except (subprocess.TimeoutExpired, OSError):
            pass
        close_leftovers(self.seen, self.marker())
        if self.proc.poll() is None:
            kill_pid(self.pid)
        shutil.rmtree(self.profile, ignore_errors=True)


def snapshot(drv, count, state, run_no, opened, failed):
    pids = memory.tree(drv.pid, drv.match)
    drv.seen |= pids
    total = sum(memory.private_memory(p) for p in pids)
    info = drv.info()
    failed_here = [f for f in failed if f["tab"] <= count]
    return {
        "browser": drv.name, "version": drv.version, "run": run_no, "tabs": count, "state": state,
        "tabs_opened": opened, "tabs_loaded": opened - len(failed_here),
        "tabs_unloaded": info.get("pending"), "pages_failed": failed_here,
        "processes": len(pids), "bytes": total, "mb": round(total / 2**20, 1),
    }


def run_browser(drv_class, args, counts, pages, run_no):
    drv = drv_class()
    rows = []
    failed = []
    opened = 0
    try:
        for count in counts:
            while opened < count:
                state = drv.open(pages[opened], args.page_timeout)
                if state != "loaded":
                    failed.append({"tab": opened + 1, "url": pages[opened], "state": state})
                opened += 1
            time.sleep(args.settle)
            rows.append(snapshot(drv, count, "loaded", run_no, opened, failed))
        time.sleep(args.idle_minutes * 60)
        rows.append(snapshot(drv, counts[-1], "idle", run_no, opened, failed))
    finally:
        drv.close()
    return rows


def print_table(rows):
    print(f"{'browser':<8} {'tabs':>4} {'state':<7} {'loaded':>6} {'unloaded':>8} {'processes':>9} {'MB':>10}")
    for r in rows:
        unloaded = "n/a" if r["tabs_unloaded"] is None else str(r["tabs_unloaded"])
        print(f"{r['browser']:<8} {r['tabs']:>4} {r['state']:<7} {r['tabs_loaded']:>6} {unloaded:>8} "
              f"{r['processes']:>9} {r['mb']:>10.1f}")
        if r["tabs_loaded"] < r["tabs"] and r["state"] == "loaded":
            print(f"  NOTE: only {r['tabs_loaded']} of {r['tabs']} tabs loaded for {r['browser']}")
        for f in r["pages_failed"]:
            print(f"  failed ({f['state']}): {f['url']}")


def main():
    parser = argparse.ArgumentParser(
        description="Memory benchmark: Silver against Chrome. See the module docstring for the growth mode.")
    parser.add_argument("--tabs", default="1,10,30", help="comma-separated tab counts; the browser grows through them")
    parser.add_argument("--browsers", default="silver,chrome")
    parser.add_argument("--idle-minutes", type=float, default=12, help="idle time before the 'idle' measurement")
    parser.add_argument("--settle", type=float, default=30, help="seconds to wait after the last page loads")
    parser.add_argument("--runs", type=int, default=1)
    parser.add_argument("--page-timeout", type=float, default=45, help="seconds to wait for each page")
    parser.add_argument("--pref", action="append", default=[], metavar="NAME=JSON", help="extra Silver pref, e.g. a.b=true")
    parser.add_argument("--json", help="write results to this file")
    args = parser.parse_args()
    SilverDriver.prefs = {k: json.loads(v) for k, v in (p.split("=", 1) for p in args.pref)}

    counts = sorted({int(x) for x in args.tabs.split(",") if x.strip()})
    pages = [line.strip() for line in (HERE / "pages.txt").read_text().splitlines()
             if line.strip() and not line.startswith("#")]
    if counts[-1] > len(pages):
        raise SystemExit(f"pages.txt has {len(pages)} pages, fewer than {counts[-1]}")

    drivers = {"silver": SilverDriver, "chrome": ChromeDriver}
    rows, versions = [], {}
    for name in args.browsers.split(","):
        if name not in drivers:
            raise SystemExit(f"unknown browser: {name}")
        for run_no in range(1, args.runs + 1):
            print(f"== {name} run {run_no} ==", flush=True)
            browser_rows = run_browser(drivers[name], args, counts, pages, run_no)
            rows += browser_rows
            versions[name] = browser_rows[0]["version"]
            print_table(browser_rows)

    print("\nSummary")
    print_table(rows)
    if args.json:
        report = {
            "date": datetime.datetime.now().isoformat(timespec="seconds"),
            "os": f"{platform.system()} {platform.release()} {platform.machine()}",
            "versions": versions, "settle": args.settle, "idle_minutes": args.idle_minutes,
            "page_timeout": args.page_timeout, "tab_counts": counts, "results": rows,
        }
        Path(args.json).write_text(json.dumps(report, indent=2))
        print(f"wrote {args.json}")


if __name__ == "__main__":
    main()
