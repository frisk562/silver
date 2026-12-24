# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Windows packaging for Silver: assemble dist/Silver, stamp silver-bin.exe,
build silver.exe and make the per-user NSIS installer.

The resource builders (version, icon group, application.ini) are pure Python
and run on any OS. Only the Win32 calls and the compiler/makensis runs need Windows."""
import ctypes, os, re, shutil, struct, subprocess, sys, tempfile
from pathlib import Path

RT_ICON, RT_GROUP_ICON, RT_VERSION = 3, 14, 16
LANG = 0x0409
BRAND = "Silver"
BIN_NAME = "silver-bin.exe"
CACHE = Path(os.environ.get("SILVER_CACHE", Path.home() / ".cache" / "silver"))


def parse_version(version):
    """'162.0.2' -> [162, 0, 2, 0]."""
    nums = [int(x) for x in re.findall(r"\d+", version)][:4]
    return nums + [0] * (4 - len(nums))


def _pad(b):
    return b + b"\0" * (-len(b) % 4)


def _block(key, value=b"", children=b"", wtype=0, value_len=None):
    """One VERSIONINFO block: wLength, wValueLength, wType, UTF-16 key, value, children; 4-byte aligned."""
    if value_len is None:
        value_len = len(value)
    raw = struct.pack("<HHH", 0, value_len, wtype) + (key + "\0").encode("utf-16-le")
    raw = _pad(raw) + value
    raw = _pad(raw) + children
    raw = _pad(raw)
    return struct.pack("<H", len(raw)) + raw[2:]


def _string(name, text):
    chars = text + "\0"
    return _block(name, chars.encode("utf-16-le"), wtype=1, value_len=len(chars))


def version_resource(version, original_name=BIN_NAME):
    """RT_VERSION payload (VS_VERSIONINFO) that names the product Silver. Contains no Mozilla or Firefox text."""
    nums = parse_version(version)
    ms = (nums[0] << 16) | nums[1]
    ls = (nums[2] << 16) | nums[3]
    fixed = struct.pack("<13I", 0xFEEF04BD, 0x00010000, ms, ls, ms, ls,
                        0x3F, 0, 0x00040004, 1, 0, 0, 0)
    dotted = ".".join(map(str, nums))
    strings = [("CompanyName", BRAND), ("FileDescription", BRAND), ("FileVersion", dotted),
               ("InternalName", "silver"), ("LegalCopyright", "Silver contributors. MPL 2.0"),
               ("OriginalFilename", original_name), ("ProductName", BRAND), ("ProductVersion", dotted)]
    table = _block("040904B0", children=b"".join(_string(k, v) for k, v in strings), wtype=1)
    sfi = _block("StringFileInfo", children=table, wtype=1)
    trans = _block("Translation", struct.pack("<I", 0x04B00409))
    var = _block("VarFileInfo", children=trans, wtype=1)
    return _block("VS_VERSION_INFO", fixed, children=sfi + var, value_len=len(fixed))


def parse_ico(data):
    """Read the entries of an .ico file. Each entry has its header fields and image bytes."""
    reserved, kind, count = struct.unpack_from("<HHH", data, 0)
    if reserved or kind != 1 or not count:
        raise ValueError("not an .ico file")
    entries = []
    for i in range(count):
        w, h, colors, _, planes, bits, size, offset = struct.unpack_from("<BBBBHHII", data, 6 + 16 * i)
        if offset + size > len(data):
            raise ValueError("truncated .ico")
        entries.append({"width": w, "height": h, "colors": colors, "planes": planes,
                        "bits": bits, "size": size, "image": data[offset:offset + size]})
    return entries


def icon_resources(ico_data):
    """Return ([(id, image bytes)], group bytes) for RT_ICON and RT_GROUP_ICON id 1."""
    entries = parse_ico(ico_data)
    icons = [(i + 1, e["image"]) for i, e in enumerate(entries)]
    group = struct.pack("<HHH", 0, 1, len(entries))
    for i, e in enumerate(entries):
        group += struct.pack("<BBBBHHIH", e["width"], e["height"], e["colors"], 0,
                             e["planes"], e["bits"], e["size"], i + 1)
    return icons, group


def render_application_ini(template, platform_ini):
    """Fill @BUILDID@ and @MILESTONE@ from the engine's platform.ini, as silver.py does on macOS."""
    gre = dict(l.split("=", 1) for l in platform_ini.splitlines() if "=" in l)
    return template.replace("@BUILDID@", gre["BuildID"]).replace("@MILESTONE@", gre["Milestone"])


def find_toolchain(cache):
    """Return (batch setup lines, compiler command). Prefers Visual Studio cl.exe, then clang-cl or clang."""
    pf = Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"))
    vswhere = pf / "Microsoft Visual Studio" / "Installer" / "vswhere.exe"
    if vswhere.exists():
        out = subprocess.run([str(vswhere), "-latest", "-products", "*", "-requires",
                              "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
                              "-property", "installationPath"], capture_output=True, text=True).stdout.strip()
        vcvars = Path(out) / "VC" / "Auxiliary" / "Build" / "vcvars64.bat" if out else None
        if vcvars and vcvars.exists():
            return [f'call "{vcvars}" >nul || exit /b 1'], "cl"
    clang = shutil.which("clang-cl") or shutil.which("clang")
    if not clang:
        for name in ("clang-cl.exe", "clang.exe"):
            if (Path(cache) / "mozbuild" / "clang" / "bin" / name).exists():
                clang = str(Path(cache) / "mozbuild" / "clang" / "bin" / name)
                break
    if clang:
        return [], f'"{clang}" --driver-mode=cl'
    raise SystemExit("No C compiler found. Install Visual Studio C++ tools or clang-cl, "
                     "or put clang on PATH.")


def build_launcher(engine, out, cache=CACHE):
    """Compile engine/launcher/launcher_win.c and its .rc into out (silver.exe)."""
    setup, cc = find_toolchain(cache)
    src = Path(engine) / "launcher"
    tmp = Path(tempfile.mkdtemp(prefix="silver-launcher-"))
    try:
        res = tmp / "launcher.res"
        obj = tmp / "launcher.obj"
        lines = ["@echo off"] + setup + [
            f'cd /d "{src}" || exit /b 1',
            f'rc /nologo /fo "{res}" launcher_win.rc || exit /b 1',
            f'{cc} /nologo /O2 /W3 /MT /DUNICODE /D_UNICODE /DNOMINMAX /DWIN32_LEAN_AND_MEAN '
            f'/Fo"{obj}" /Fe"{Path(out).resolve()}" launcher_win.c "{res}" '
            f'/link /MANIFEST:NO /SUBSYSTEM:WINDOWS shell32.lib user32.lib || exit /b 1',
        ]
        bat = tmp / "build.bat"
        bat.write_text("\r\n".join(lines) + "\r\n")
        subprocess.run(["cmd", "/c", str(bat)], check=True)
    except subprocess.CalledProcessError as e:
        raise SystemExit(f"launcher build failed: {e}")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def replace_resources(exe, resources):
    """Delete the icons and version info in exe, then add resources given as (type, id, data).
    Uses BeginUpdateResourceW / UpdateResourceW / EndUpdateResourceW through ctypes. Windows only."""
    if sys.platform != "win32":
        raise OSError("resource update needs Windows")
    from ctypes import wintypes as wt
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    PNAME = ctypes.WINFUNCTYPE(wt.BOOL, wt.HMODULE, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p)
    PLANG = ctypes.WINFUNCTYPE(wt.BOOL, wt.HMODULE, ctypes.c_void_p, ctypes.c_void_p, wt.WORD, ctypes.c_void_p)
    k32.LoadLibraryExW.restype = wt.HMODULE
    k32.LoadLibraryExW.argtypes = [wt.LPCWSTR, wt.HANDLE, wt.DWORD]
    k32.FreeLibrary.argtypes = [wt.HMODULE]
    k32.EnumResourceNamesW.argtypes = [wt.HMODULE, ctypes.c_void_p, PNAME, ctypes.c_void_p]
    k32.EnumResourceLanguagesW.argtypes = [wt.HMODULE, ctypes.c_void_p, ctypes.c_void_p, PLANG, ctypes.c_void_p]
    k32.BeginUpdateResourceW.restype = ctypes.c_void_p
    k32.BeginUpdateResourceW.argtypes = [wt.LPCWSTR, wt.BOOL]
    k32.UpdateResourceW.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, wt.WORD,
                                    ctypes.c_void_p, wt.DWORD]
    k32.EndUpdateResourceW.argtypes = [ctypes.c_void_p, wt.BOOL]

    # Find every existing icon, icon group and version entry, with its language, so it can be deleted.
    module = k32.LoadLibraryExW(str(exe), None, 0x2)  # LOAD_LIBRARY_AS_DATAFILE
    if not module:
        raise ctypes.WinError(ctypes.get_last_error())
    existing = []
    try:
        for rtype in (RT_ICON, RT_GROUP_ICON, RT_VERSION):
            names = []

            @PNAME
            def on_name(h, t, name, p, _names=names):
                # Small values are numeric ids; others point to text that dies with the module, so copy it.
                _names.append(name if (name or 0) < 0x10000 else ctypes.create_unicode_buffer(ctypes.wstring_at(name)))
                return True

            k32.EnumResourceNamesW(module, rtype, on_name, None)
            for name in names:
                langs = []

                @PLANG
                def on_lang(h, t, n, lang, p, _langs=langs):
                    _langs.append(lang)
                    return True

                k32.EnumResourceLanguagesW(module, rtype, name, on_lang, None)
                existing += [(rtype, name, lang) for lang in langs]
    finally:
        k32.FreeLibrary(module)

    handle = k32.BeginUpdateResourceW(str(exe), False)
    if not handle:
        raise ctypes.WinError(ctypes.get_last_error())
    ok = False
    try:
        for rtype, name, lang in existing:
            if not k32.UpdateResourceW(handle, rtype, name, lang, None, 0):
                raise ctypes.WinError(ctypes.get_last_error())
        for rtype, rid, data in resources:
            buf = ctypes.create_string_buffer(bytes(data), len(data))
            if not k32.UpdateResourceW(handle, rtype, rid, LANG, buf, len(data)):
                raise ctypes.WinError(ctypes.get_last_error())
        ok = True
    finally:
        if not k32.EndUpdateResourceW(handle, not ok) and ok:
            raise ctypes.WinError(ctypes.get_last_error())


def assemble(obj, dist, engine):
    """Build dist/Silver from the engine's obj/dist/bin. Returns the folder."""
    obj, dist, engine = Path(obj), Path(dist), Path(engine)
    app = dist / "Silver"
    shutil.rmtree(app, ignore_errors=True)
    shutil.copytree(obj / "dist" / "bin", app)  # symlinks are followed
    (app / "firefox.exe").rename(app / BIN_NAME)
    platform_ini = app / "platform.ini"
    if not platform_ini.exists():
        raise SystemExit(f"missing {platform_ini}")
    template = (engine / "app" / "application.ini").read_text(encoding="utf-8")
    ini = render_application_ini(template, platform_ini.read_text(encoding="utf-8"))
    (app / "browser").mkdir(exist_ok=True)
    (app / "browser" / "application.ini").write_text(ini, encoding="utf-8")
    build_launcher(engine, app / "silver.exe")
    version = re.search(r"^Version=(.+)$", template, re.M).group(1).strip()
    icons, group = icon_resources((engine / "branding" / "silver" / "firefox.ico").read_bytes())
    resources = [(RT_ICON, rid, data) for rid, data in icons]
    resources += [(RT_GROUP_ICON, 1, group), (RT_VERSION, 1, version_resource(version))]
    replace_resources(app / BIN_NAME, resources)
    return app


def package(app, dist, version):
    """Run makensis on silver.nsi. Writes dist/SilverSetup-x64.exe and returns its path."""
    app, dist = Path(app), Path(dist)
    out = dist / "SilverSetup-x64.exe"
    out.unlink(missing_ok=True)
    makensis = shutil.which("makensis")
    if not makensis:
        candidate = Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "NSIS" / "makensis.exe"
        if not candidate.exists():
            raise SystemExit("makensis not found. Install NSIS (https://nsis.sourceforge.io).")
        makensis = str(candidate)
    nsi = Path(__file__).with_name("silver.nsi")
    subprocess.run([makensis, "/V2", f"/DVERSION={version}", f"/DAPPDIR={app.resolve()}",
                    f"/DOUTFILE={out.resolve()}", str(nsi)], check=True)
    return out
