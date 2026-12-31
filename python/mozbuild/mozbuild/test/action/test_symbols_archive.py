# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import tempfile
import unittest
from unittest import mock

import mozunit

from mozbuild.action import symbols_archive


class TestSymbolsArchive(unittest.TestCase):
    def test_stale_archive_removed(self):
        for name, flags in (
            ("target.crashreporter-symbols.zip", []),
            (
                "target.crashreporter-symbols-gtest-full.tar.zst",
                ["--full-archive", "--test-only"],
            ),
        ):
            with self.subTest(name=name), tempfile.TemporaryDirectory() as tmp:
                archive = os.path.join(tmp, name)
                with open(archive, "w") as fh:
                    fh.write("stale")
                with mock.patch.dict(os.environ, {"MH_BRANCH": "mozilla-central"}):
                    symbols_archive.main([archive, os.path.join(tmp, "none"), *flags])
                self.assertFalse(os.path.exists(archive))


if __name__ == "__main__":
    mozunit.main()
