# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import subprocess
import sys
import tempfile
import unittest

from mozunit import main

IPDL_PY = os.path.join(os.path.dirname(__file__), "..", "..", "ipdl.py")


class TestIpdlOptions(unittest.TestCase):
    def _run(self, *args):
        return subprocess.run(
            [sys.executable, IPDL_PY, *args],
            capture_output=True,
            text=True,
            check=False,
        )

    def test_depfile(self):
        with tempfile.TemporaryDirectory() as tmp:
            sync_messages = os.path.join(tmp, "sync-messages.ini")
            message_metadata = os.path.join(tmp, "message-metadata.ini")
            for path in (sync_messages, message_metadata):
                with open(path, "w"):
                    pass
            depfile = os.path.join(tmp, "ipdl.track.pp")
            result = self._run(
                f"--sync-msg-list={sync_messages}",
                f"--msg-metadata={message_metadata}",
                f"--outheaders-dir={tmp}",
                f"--outcpp-dir={tmp}",
                f"--depfile={depfile}",
                "--depfile-target=ipdl.track",
                os.path.join(
                    os.path.dirname(__file__), "..", "ipdl", "ok", "Pempty.ipdl"
                ),
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            with open(depfile) as fh:
                target, modules = fh.readline().split(": ", 1)
        self.assertEqual(target, "ipdl.track")
        self.assertLessEqual(
            {"ipdl/ipdl.py", "ipdl/parser.py", "ply/yacc.py"},
            {"/".join(module.split("/")[-2:]) for module in modules.split()},
        )

    def test_depfile_without_target(self):
        result = self._run("--depfile=ipdl.track.pp")
        self.assertEqual(result.returncode, 2)
        self.assertIn(
            "--depfile and --depfile-target must be given together", result.stderr
        )

    def test_depfile_target_without_depfile(self):
        result = self._run("--depfile-target=ipdl.track")
        self.assertEqual(result.returncode, 2)
        self.assertIn(
            "--depfile and --depfile-target must be given together", result.stderr
        )


if __name__ == "__main__":
    main()
