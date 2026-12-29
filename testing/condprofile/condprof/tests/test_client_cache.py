import tempfile
import unittest
from pathlib import Path

import mozunit

from condprof.client import _check_profile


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


if __name__ == "__main__":
    mozunit.main()
