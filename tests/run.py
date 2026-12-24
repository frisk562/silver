#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Runs tests/app/**/*.js inside the real browser, using this checkout's silver/ sources.

    python3 tests/run.py [--headed] [--built] [test files...]

SILVER_APP picks the browser executable. --built uses the UI code inside the app instead of silver/.
A test is the body of an async function with chrome privileges, run in a browser window.
Available: window, gBrowser, Services, assert, imp(path), openTab(url, userContextId), waitFor(fn), sleep(ms),
BASE (local http server: /form.html, /set?name=value, /cookies),
note(text) prints a remark, e.g. about a part that this machine cannot test. A line "// ---restart---" quits
and restarts the browser with the same data. Prefs: a first line like // prefs: {"a.b": 1}
A line "// built-only" always uses the built UI: page processes cannot load sources from a checkout.
"""
import json, os, platform, re, shutil, socket, subprocess, sys, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGES = ROOT / "tests" / "pages"
APP = os.environ.get("SILVER_APP") or str(ROOT / "dist" / (
    "Silver.app/Contents/MacOS/silver" if platform.system() == "Darwin" else "Silver/silver.exe"))
PREFS = {"marionette.port": 0, "browser.startup.page": 3, "browser.sessionstore.resume_from_crash": True,
         "browser.sessionstore.interval": 500, "app.normandy.enabled": False, "browser.newtabpage.enabled": False,
         "browser.startup.homepage": "about:blank", "network.captive-portal-service.enabled": False,
         "network.connectivity-service.enabled": False, "browser.tabs.warnOnClose": False,
         "browser.warnOnQuit": False, "toolkit.cosmeticAnimations.enabled": False}
PRELUDE = r"""
const __done = arguments[arguments.length - 1], BASE = arguments[0];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const imp = p => ChromeUtils.importESModule("resource://silver/" + p);
const waitFor = async (fn, what = String(fn), ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const v = await fn(); if (v) return v; }
  throw new Error("timed out: " + what);
};
const openTab = async (url, userContextId = 0) => {
  const t = gBrowser.addTab(url, { userContextId, triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
  await waitFor(() => !t.hasAttribute("busy") && t.linkedBrowser.currentURI.spec === url, "load " + url);
  return t;
};
const __notes = [], note = text => __notes.push(text);
const assert = {
  ok(v, m = "expected truthy") { if (!v) throw new Error(m + ` (got ${v})`); },
  equal(a, b, m = "") { a = JSON.stringify(a); b = JSON.stringify(b); if (a !== b) throw new Error(`${m} expected ${b}, got ${a}`); },
  async throws(fn, m = "expected an error") { try { await fn(); } catch { return; } throw new Error(m); },
};
(async () => {
"""
POSTLUDE = "\n})().then(() => __done({ notes: __notes }), e => __done({ notes: __notes, error: `${e}\\n${e?.stack ?? ''}` }));"

class Pages(BaseHTTPRequestHandler):
    def do_GET(self):
        path, _, query = self.path.partition("?")
        self.send_response(200)
        self.send_header("Content-Type", "text/javascript" if path.endswith(".js") else "text/html")
        body = b"<!doctype html><title>page</title>"
        if path == "/set":
            self.send_header("Set-Cookie", f"{query}; Max-Age=9999; Path=/")
        elif path == "/cookies":
            body = f"<!doctype html><title>{self.headers.get('Cookie') or 'none'}</title>".encode()
        elif (f := (PAGES / path.lstrip("/")).resolve()).is_file() and PAGES in f.parents:
            body = f.read_bytes()
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *args): pass

class Browser:
    def __init__(self, profile, headed, built):
        env = {**os.environ, "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1", "MOZ_CRASHREPORTER_DISABLE": "1"}
        env.pop("SILVER_DEV_ROOT", None)
        if not built:
            env.update(SILVER_DEV_ROOT=str(ROOT / "silver"), MOZ_DEVELOPER_REPO_DIR=str(ROOT))
        port_file = Path(profile) / "MarionetteActivePort"
        port_file.unlink(missing_ok=True)
        self.log = open(Path(profile) / "silver-test.log", "ab")
        self.proc = subprocess.Popen([APP, "--no-remote", "--profile", str(profile), "--marionette"]
                                     + ([] if headed else ["--headless"]), env=env, stdout=self.log, stderr=self.log)
        end = time.time() + 90
        while not (port_file.exists() and port_file.read_text().strip()):
            if time.time() > end or self.proc.poll() is not None:
                raise RuntimeError("browser did not start")
            time.sleep(.1)
        self.sock = socket.create_connection(("127.0.0.1", int(port_file.read_text())), 90)
        self.buf, self.n = b"", 0
        self._read()
        self.cmd("WebDriver:NewSession")
        self.cmd("Marionette:SetContext", value="chrome")
        self.cmd("WebDriver:SetTimeouts", script=80000)
    def _read(self):
        while b":" not in self.buf: self._recv()
        size, _, self.buf = self.buf.partition(b":")
        while len(self.buf) < int(size): self._recv()
        msg, self.buf = self.buf[:int(size)], self.buf[int(size):]
        return json.loads(msg)
    def _recv(self):
        data = self.sock.recv(65536)
        if not data: raise RuntimeError("browser closed the connection")
        self.buf += data
    def cmd(self, name, **params):
        self.n += 1
        body = json.dumps([0, self.n, name, params]).encode()
        self.sock.sendall(str(len(body)).encode() + b":" + body)
        _, _, err, result = self._read()
        if err: raise RuntimeError(err["message"] + "\n" + err.get("stacktrace", ""))
        return result
    def run(self, js, *args):
        return self.cmd("WebDriver:ExecuteAsyncScript", script=js, args=list(args))["value"]
    def quit(self):
        try:
            self.cmd("Marionette:Quit", flags=["eAttemptQuit"])
        except (RuntimeError, OSError): pass
        try: self.proc.wait(30)
        except subprocess.TimeoutExpired: self.proc.kill(); self.proc.wait()
        self.sock.close(); self.log.close()

def run_test(path, base, headed, built):
    source = path.read_text(encoding="utf-8")
    built = built or bool(re.search(r"^// built-only", source, flags=re.M))
    prefs = dict(PREFS)
    if m := re.match(r"//\s*prefs:\s*(\{.*\})", source): prefs.update(json.loads(m[1]))
    profile = tempfile.mkdtemp(prefix="silver-test-")
    (Path(profile) / "user.js").write_text("".join(f"user_pref({json.dumps(k)}, {json.dumps(v)});\n" for k, v in prefs.items()))
    error = None
    try:
        for part in re.split(r"^// ---restart---.*$", source, flags=re.M):
            browser = Browser(profile, headed, built)
            try:
                result = browser.run(PRELUDE + part + POSTLUDE, base)
                error = result.get("error")
                for text in result["notes"]: print(f"NOTE {path.stem}: {text}", flush=True)
            except RuntimeError as e:
                error = str(e)
            finally:
                browser.quit()
            if error: break
    except (RuntimeError, OSError) as e:
        error = str(e)
    if error:
        log = (Path(profile) / "silver-test.log").read_text(errors="replace").splitlines()
        error += "\n" + "\n".join(l for l in log if "silver" in l.lower() and "sandbox_ext" not in l)[-2500:]
    shutil.rmtree(profile, ignore_errors=True)
    return error

def main():
    args = sys.argv[1:]
    headed, built = "--headed" in args, "--built" in args
    files = [Path(a).resolve() for a in args if not a.startswith("--")] or sorted((ROOT / "tests" / "app").rglob("*.js"))
    server = ThreadingHTTPServer(("127.0.0.1", 0), Pages)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    failed = 0
    for f in files:
        start = time.time()
        error = run_test(f, f"http://127.0.0.1:{server.server_port}", headed, built)
        failed += bool(error)
        print(f"{'FAIL' if error else 'ok  '} {f.stem} ({time.time() - start:.1f}s)" + (f"\n{error}" if error else ""), flush=True)
    print(f"{len(files) - failed} passed, {failed} failed")
    return 1 if failed else 0

if __name__ == "__main__":
    sys.exit(main())
