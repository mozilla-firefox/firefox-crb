import tempfile
import unittest
from pathlib import Path

import mozunit

from condprof.client import (
    _check_profile,
    compute_customization_key,
    get_profile_archive_name,
)


class TestCheckProfile(unittest.TestCase):
    def test_tolerates_a_profile_without_user_js(self):
        """Customizations may delete user.js after the build."""
        profile = tempfile.mkdtemp()
        with open(Path(profile, "prefs.js"), "w") as f:
            f.write('user_pref("marionette.port", 2828);\n')
            f.write('user_pref("keep.me", true);\n')

        _check_profile(profile)

        prefs = Path(profile, "prefs.js").read_text()
        self.assertNotIn("marionette.port", prefs)
        self.assertIn("keep.me", prefs)
        self.assertIn("profile.conditioned", prefs)
        self.assertFalse(Path(profile, "user.js").exists())


class TestProfileArchiveName(unittest.TestCase):
    def test_plain_customization(self):
        self.assertEqual(
            get_profile_archive_name("linux64", "settled", "default"),
            "profile-linux64-settled-default.tgz",
        )

    def test_version_prefix(self):
        self.assertEqual(
            get_profile_archive_name("win64", "full", "default", version="140.0"),
            "profile-v140.0-win64-full-default.tgz",
        )

    def test_customization_paths_use_their_basename(self):
        for path in ("/x/mine.json", "/x/mine", "mine.json", "mine"):
            self.assertEqual(compute_customization_key(path), "mine")

    def test_json_override_is_hashed(self):
        customization = '{"customization": "default", "max_urls": 10}'
        name = get_profile_archive_name("linux64", "settled", customization)
        key = compute_customization_key(customization)
        self.assertEqual(name, f"profile-linux64-settled-{key}.tgz")
        self.assertNotIn("{", name)


if __name__ == "__main__":
    mozunit.main()
