#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Silver build driver: fetch | sync | build | assemble | package | run | all"""
import json, os, platform, plistlib, shutil, subprocess, sys
from pathlib import Path

from package import mac, windows

ROOT = Path(__file__).resolve().parent.parent
ENGINE = ROOT / "engine"
VER = json.loads((ENGINE / "version.json").read_text())
CACHE = Path(os.environ.get("SILVER_CACHE", Path.home() / ".cache" / "silver"))
SRC = CACHE / f"firefox-{VER['firefox']}"
OBJ = CACHE / f"obj-{platform.system().lower()}-{platform.machine().lower()}"
DIST = Path(os.environ.get("SILVER_DIST", ROOT / "dist"))
ENV = {**os.environ, "MOZCONFIG": str(CACHE / "mozconfig"), "MOZBUILD_STATE_PATH": str(CACHE / "mozbuild"),
       "MACH_NO_TERMINAL_FOOTER": "1"}

def sh(*cmd, **kw):
    print("+", *cmd, flush=True)
    subprocess.run([str(c) for c in cmd], check=True, **kw)

def fetch():
    if not (SRC / ".git").exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        sh("git", "clone", "--depth", "60", "--single-branch", "--branch", VER["tag"],
           "https://github.com/mozilla-firefox/firefox", SRC)
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=SRC, text=True).strip()
    if head != VER["commit"]:
        sys.exit(f"engine checkout is {head}, expected {VER['commit']}")

def sync():
    """Reset the checkout to pristine, then lay our branding and patches on top."""
    sh("git", "checkout", "-q", ".", cwd=SRC)
    dest = SRC / "browser" / "branding" / "silver"
    shutil.rmtree(dest, ignore_errors=True)
    shutil.copytree(ENGINE / "branding" / "silver", dest)
    comp = SRC / "browser" / "components" / "silver"
    shutil.rmtree(comp, ignore_errors=True)
    shutil.copytree(ENGINE / "component", comp)
    shutil.copytree(ROOT / "silver", comp / "src")
    files = sorted(p.relative_to(comp / "src").as_posix() for p in (comp / "src").rglob("*") if p.is_file() and not p.name.startswith("."))
    with open(comp / "jar.mn", "a") as jar:
        jar.writelines(f"  silver/{f} (src/{f})\n" for f in files)
    for p in sorted((ENGINE / "patches").glob("*.patch")):
        sh("git", "apply", p, cwd=SRC)
    (CACHE / "mozconfig").write_text((ENGINE / "mozconfig.common").read_text() + f"\nmk_add_options MOZ_OBJDIR={OBJ.as_posix()}\n")

def build():
    sh(sys.executable, SRC / "mach", "--no-interactive", "build", cwd=SRC, env=ENV)

def assemble():
    if platform.system() == "Windows":
        print(windows.assemble(OBJ, DIST, ENGINE))
        return
    built = next(p for p in (OBJ / "dist").glob("*.app"))
    app = DIST / "Silver.app"
    shutil.rmtree(app, ignore_errors=True)
    DIST.mkdir(exist_ok=True)
    sh("cp", "-RL", built, app)
    macos = app / "Contents" / "MacOS"
    (macos / "firefox").rename(macos / "silver-bin")
    sh("clang", "-O2", "-Wall", "-arch", "arm64", "-arch", "x86_64", "-mmacosx-version-min=11.0",
       "-o", macos / "silver", ENGINE / "launcher" / "launcher_mac.c")
    gre = (app / "Contents" / "Resources" / "platform.ini").read_text()
    gre = dict(l.split("=", 1) for l in gre.splitlines() if "=" in l)
    ini = (ENGINE / "app" / "application.ini").read_text().replace("@BUILDID@", gre["BuildID"]).replace("@MILESTONE@", gre["Milestone"])
    (app / "Contents" / "Resources" / "browser" / "application.ini").write_text(ini)
    plist = app / "Contents" / "Info.plist"
    info = plistlib.loads(plist.read_bytes())
    info.update(CFBundleExecutable="silver", CFBundleName="Silver", CFBundleIdentifier="app.silver.browser")
    plist.write_bytes(plistlib.dumps(info))
    sh("codesign", "--force", "--deep", "--sign", "-", app)
    print(app)

def package():
    if platform.system() == "Windows":
        print(windows.package(DIST / "Silver", DIST, VER["firefox"]))
    else:
        print(mac.package(DIST / "Silver.app", DIST, platform.machine()))

def run():
    sh(DIST / ("Silver/silver.exe" if platform.system() == "Windows" else "Silver.app/Contents/MacOS/silver"), *sys.argv[2:])

def all():
    fetch(); sync(); build(); assemble()

if __name__ == "__main__":
    {f.__name__: f for f in (fetch, sync, build, assemble, package, run, all)}[sys.argv[1] if len(sys.argv) > 1 else "all"]()
