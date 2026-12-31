# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import tempfile
import unittest
from unittest import mock

import mozunit

from mozbuild.action import sccache_stats


class TestSccacheStats(unittest.TestCase):
    def _main(self, environ):
        calls = []

        def call(command, stdout=None):
            calls.append(command)
            if stdout:
                stdout.write("{}\n")
            return 2

        with mock.patch.object(
            sccache_stats.buildconfig, "substs", {"CCACHE": "/sccache"}
        ), mock.patch.dict(os.environ, environ, clear=True), mock.patch.object(
            sccache_stats.subprocess, "call", call
        ):
            return sccache_stats.main([]), calls

    def test_main(self):
        with tempfile.TemporaryDirectory() as tmp:
            status, calls = self._main({"UPLOAD_PATH": tmp})
            with open(os.path.join(tmp, "sccache-stats.json"), encoding="utf-8") as fh:
                self.assertEqual(fh.read(), "{}\n")
            self.assertEqual(os.listdir(tmp), ["sccache-stats.json"])
        self.assertEqual(status, 0)
        self.assertEqual(
            calls,
            [
                ["/sccache", "--show-adv-stats", "--stats-format=json"],
                ["/sccache", "--show-adv-stats"],
            ],
        )

    def test_main_without_upload_path(self):
        status, calls = self._main({})
        self.assertEqual(status, 0)
        self.assertEqual(calls, [["/sccache", "--show-adv-stats"]])

    def test_main_missing_upload_path(self):
        with tempfile.TemporaryDirectory() as tmp:
            status, calls = self._main({"UPLOAD_PATH": os.path.join(tmp, "missing")})
        self.assertEqual(status, 0)
        self.assertEqual(calls, [["/sccache", "--show-adv-stats"]])


if __name__ == "__main__":
    mozunit.main()
