# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Checks that tools/bench/memory.py finds a process tree and sums its memory.

    python3 tests/test_bench.py
"""
import os
import signal
import subprocess
import sys
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools" / "bench"))
import memory  # noqa: E402

MB = 1024 * 1024

# The child touches 200 MB, then starts a grandchild and reports its pid on stdout.
CHILD = r"""
import subprocess, sys, time
blob = b"\x01" * (200 * 1024 * 1024)
grand = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(120)"])
print(grand.pid, flush=True)
time.sleep(120)
"""


class TreeMemoryTest(unittest.TestCase):
    def test_tree_finds_grandchild_and_total_counts_memory(self):
        child = subprocess.Popen([sys.executable, "-c", CHILD], stdout=subprocess.PIPE, text=True)
        grand = None
        try:
            grand = int(child.stdout.readline())
            time.sleep(1)  # let the allocation settle
            pids = memory.tree(child.pid)
            self.assertIn(child.pid, pids)
            self.assertIn(grand, pids)
            total, count = memory.total(child.pid)
            self.assertGreaterEqual(count, 2)
            self.assertGreaterEqual(total, 200 * MB, f"total {total / MB:.1f} MB is below 200 MB")
            self.assertLess(total, 400 * MB, f"total {total / MB:.1f} MB is above 400 MB")
        finally:
            child.kill()
            child.wait()
            child.stdout.close()
            if grand is not None:
                try:
                    if sys.platform == "win32":
                        subprocess.run(["taskkill", "/F", "/PID", str(grand)], capture_output=True)
                    else:
                        os.kill(grand, signal.SIGKILL)
                except OSError:
                    pass


if __name__ == "__main__":
    unittest.main()
