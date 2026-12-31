# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import tarfile
import tempfile
import unittest
from unittest import mock

import mozunit

from mozbuild.action import package_generated_sources


class TestPackageGeneratedSources(unittest.TestCase):
    def test_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = os.path.join(tmp, "a.h")
            with open(source, "w") as fh:
                fh.write("generated")
            output = os.path.join(tmp, "dist", "target.generated-files.tar.gz")
            os.makedirs(os.path.dirname(output))
            with mock.patch.object(
                package_generated_sources.buildconfig, "substs", {}
            ), mock.patch.object(
                package_generated_sources.buildconfig, "topobjdir", tmp
            ), mock.patch.object(
                package_generated_sources,
                "get_generated_sources",
                return_value=[("a.h", source), ("outside.h", "/outside.h")],
            ):
                package_generated_sources.main([output])

            with tarfile.open(output) as tar:
                self.assertEqual(tar.getnames(), ["a.h"])


if __name__ == "__main__":
    mozunit.main()
