# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import sys
import unittest
from unittest import mock

import mozunit

from mozbuild.action import upload_symbols


class TestUploadSymbols(unittest.TestCase):
    def test_upload(self):
        archive = "dist/target.crashreporter-symbols-full.tar.zst"
        with mock.patch.object(
            upload_symbols.buildconfig, "topsrcdir", "/src"
        ), mock.patch.object(upload_symbols.subprocess, "call", return_value=4) as call:
            status = upload_symbols.main([archive])
        self.assertEqual(status, 4)
        call.assert_called_once_with([
            sys.executable,
            "-u",
            "/src/toolkit/crashreporter/tools/upload_symbols.py",
            archive,
        ])


if __name__ == "__main__":
    mozunit.main()
