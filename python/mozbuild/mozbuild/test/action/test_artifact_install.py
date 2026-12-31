# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import sys
import unittest
from unittest import mock

import mozunit

from mozbuild.action import artifact_install


class TestArtifactInstall(unittest.TestCase):
    def _main(self, argv, environ):
        with mock.patch.object(
            artifact_install.buildconfig, "topsrcdir", "/src"
        ), mock.patch.dict(os.environ, environ, clear=True), mock.patch.object(
            artifact_install.subprocess, "call", return_value=3
        ) as call:
            self.assertEqual(artifact_install.main(argv), 3)
        return call.call_args

    def test_main(self):
        self.assertEqual(
            self._main(["--symbols", "--no-tests"], {}),
            mock.call([
                sys.executable,
                "/src/mach",
                "--log-no-times",
                "artifact",
                "install",
                "--symbols",
                "--no-tests",
            ]),
        )

    def test_main_verbose(self):
        self.assertEqual(
            self._main([], {"BUILD_VERBOSE_LOG": "1"}),
            mock.call([
                sys.executable,
                "/src/mach",
                "--log-no-times",
                "artifact",
                "install",
                "-v",
            ]),
        )


if __name__ == "__main__":
    mozunit.main()
