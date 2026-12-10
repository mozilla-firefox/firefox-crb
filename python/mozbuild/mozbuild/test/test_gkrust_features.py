# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import unittest
from collections import defaultdict
from pathlib import Path

import mozunit
import toml


class TestGkrustFeatures(unittest.TestCase):
    def test_zipwriter(self):
        rust_dir = Path(__file__).resolve().parents[4] / "toolkit/library/rust"
        manifest = toml.load(rust_dir / "shared/Cargo.toml")
        dependency = manifest["dependencies"]["zipwriter"]
        features_file = rust_dir / "gkrust-features.mozbuild"
        code = compile(features_file.read_text(), str(features_file), "exec")

        for enabled in (False, True):
            with self.subTest(enabled=enabled):
                context = {"CONFIG": defaultdict(lambda: None, MOZ_ZIPWRITER=enabled)}
                exec(code, context)
                features = context["gkrust_features"]
                selected = not dependency.get("optional", False) or (
                    "gkrust-shared/zipwriter" in features
                )
                self.assertEqual(selected, enabled)


if __name__ == "__main__":
    mozunit.main()
