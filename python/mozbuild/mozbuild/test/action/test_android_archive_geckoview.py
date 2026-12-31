# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import sys
import unittest
from unittest import mock

import mozunit

from mozbuild.action import android_archive_geckoview


class TestAndroidArchiveGeckoview(unittest.TestCase):
    def test_main(self):
        with mock.patch.object(
            android_archive_geckoview.buildconfig, "topsrcdir", "/src"
        ), mock.patch.dict(os.environ, {"FOO": "1"}, clear=True), mock.patch.object(
            android_archive_geckoview.subprocess, "call", return_value=3
        ) as call:
            status = android_archive_geckoview.main(["--no-configuration-cache"])
        self.assertEqual(status, 3)
        self.assertEqual(
            call.call_args,
            mock.call(
                [
                    sys.executable,
                    "/src/mach",
                    "--log-no-times",
                    "android",
                    "archive-geckoview",
                    "--no-configuration-cache",
                ],
                env={"FOO": "1", "GRADLE_INVOKED_WITHIN_MACH_BUILD": "1"},
            ),
        )


if __name__ == "__main__":
    mozunit.main()
