# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Packaging tests. Run: python3 tests/test_package.py (any OS; the DMG test runs on macOS only)."""
import plistlib, shutil, struct, subprocess, sys, tempfile, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
from package import mac, windows  # noqa: E402

ICO = ROOT / "engine" / "branding" / "silver" / "firefox.ico"


def _walk(data, off, end, out):
    """Parse one VERSIONINFO block at off; record string values and the fixed info."""
    wlen, vlen, wtype = struct.unpack_from("<HHH", data, off)
    k = off + 6
    while data[k:k + 2] != b"\0\0":
        k += 2
    key = data[off + 6:k].decode("utf-16-le")
    val = (k + 2 + 3) & ~3
    val_end = val + (vlen * 2 if wtype == 1 else vlen)
    if wtype == 1 and vlen:
        out[key] = data[val:val_end].decode("utf-16-le").rstrip("\0")
    elif key == "VS_VERSION_INFO":
        out["fixed"] = data[val:val_end]
    child = (val_end + 3) & ~3
    block_end = off + wlen
    while child < block_end:
        child_len = struct.unpack_from("<H", data, child)[0]
        _walk(data, child, block_end, out)
        child = (child + child_len + 3) & ~3
    return out


class VersionResourceTest(unittest.TestCase):
    def setUp(self):
        self.data = windows.version_resource("162.0.2")
        self.info = _walk(self.data, 0, len(self.data), {})

    def test_strings_name_silver_only(self):
        for key in ("ProductName", "CompanyName", "FileDescription"):
            self.assertEqual(self.info[key], "Silver", key)
        self.assertEqual(self.info["OriginalFilename"], "silver-bin.exe")
        self.assertEqual(self.info["ProductVersion"], "162.0.2.0")
        text = " ".join(str(v) for k, v in self.info.items() if k != "fixed").lower()
        self.assertNotIn("mozilla", text)
        self.assertNotIn("firefox", text)

    def test_fixed_info_signature_and_version(self):
        sig, _, ms, ls, pms, pls = struct.unpack_from("<6I", self.info["fixed"], 0)
        self.assertEqual(sig, 0xFEEF04BD)
        self.assertEqual((ms >> 16, ms & 0xFFFF, ls >> 16, ls & 0xFFFF), (162, 0, 2, 0))
        self.assertEqual((pms, pls), (ms, ls))

    def test_block_lengths_are_aligned(self):
        self.assertEqual(len(self.data) % 4, 0)
        self.assertEqual(struct.unpack_from("<H", self.data, 0)[0], len(self.data))


class IconResourceTest(unittest.TestCase):
    def test_group_matches_ico(self):
        src = ICO.read_bytes()
        entries = windows.parse_ico(src)
        icons, group = windows.icon_resources(src)
        self.assertEqual(len(icons), len(entries))
        reserved, kind, count = struct.unpack_from("<HHH", group, 0)
        self.assertEqual((reserved, kind, count), (0, 1, len(entries)))
        for i, e in enumerate(entries):
            w, h, colors, _, planes, bits, size, rid = struct.unpack_from("<BBBBHHIH", group, 6 + 14 * i)
            self.assertEqual((w, h, colors, planes, bits, size), (e["width"], e["height"], e["colors"],
                                                                 e["planes"], e["bits"], e["size"]))
            self.assertEqual(rid, icons[i][0])
            self.assertEqual(icons[i][1], e["image"])
            self.assertEqual(len(e["image"]), size)

    def test_rejects_non_ico(self):
        with self.assertRaises(ValueError):
            windows.parse_ico(b"\0" * 32)


class ApplicationIniTest(unittest.TestCase):
    def test_placeholders_filled(self):
        template = (ROOT / "engine" / "app" / "application.ini").read_text()
        out = windows.render_application_ini(template, "[Build]\nBuildID=20261201000000\nMilestone=162.0\n")
        self.assertNotIn("@", out)
        self.assertIn("BuildID=20261201000000", out)
        self.assertIn("MinVersion=162.0", out)


@unittest.skipUnless(sys.platform == "darwin", "hdiutil runs on macOS only")
class DmgTest(unittest.TestCase):
    def test_dmg_verifies(self):
        with tempfile.TemporaryDirectory(prefix="silver-test-") as tmp:
            app = Path(tmp) / "Silver.app"
            (app / "Contents" / "MacOS").mkdir(parents=True)
            (app / "Contents" / "MacOS" / "silver").write_text("#!/bin/sh\n")
            (app / "Contents" / "MacOS" / "silver").chmod(0o755)
            with (app / "Contents" / "Info.plist").open("wb") as f:
                plistlib.dump({"CFBundleExecutable": "silver", "CFBundleName": "Silver"}, f)
            dmg = mac.package(app, Path(tmp) / "dist", "test")
            self.assertEqual(dmg.name, "Silver-test.dmg")
            self.assertTrue(dmg.exists())
            subprocess.run(["hdiutil", "verify", str(dmg)], check=True, capture_output=True)
            shutil.rmtree(Path(tmp) / "dist", ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
