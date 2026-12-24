# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""macOS packaging: dist/Silver-<arch>.dmg with Silver.app and a link to /Applications."""
import subprocess, sys, tempfile
from pathlib import Path


def package(app, dist, arch):
    """Build a compressed disk image from the assembled app bundle. Returns the .dmg path."""
    if sys.platform != "darwin":
        sys.exit("mac.package: needs macOS (hdiutil)")
    app, dist = Path(app), Path(dist)
    dist.mkdir(parents=True, exist_ok=True)
    out = dist / f"Silver-{arch}.dmg"
    out.unlink(missing_ok=True)
    with tempfile.TemporaryDirectory(prefix="silver-dmg-") as tmp:
        stage = Path(tmp) / "stage"
        stage.mkdir()
        # ditto keeps symlinks, permissions and code signatures intact.
        subprocess.run(["ditto", str(app), str(stage / app.name)], check=True)
        (stage / "Applications").symlink_to("/Applications")
        subprocess.run(["hdiutil", "create", "-quiet", "-volname", "Silver", "-srcfolder", str(stage),
                        "-format", "UDZO", "-imagekey", "zlib-level=9", "-ov", str(out)], check=True)
    return out
