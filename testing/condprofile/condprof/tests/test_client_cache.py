import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import mozunit

from condprof.client import (
    ProfileNotFoundError,
    _check_profile,
    compute_customization_key,
    get_profile,
    get_profile_archive_name,
    save_profile_to_cache,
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

    def test_get_profile_looks_up_the_same_name(self):
        """A locally cached archive is only found if it was written under
        the name this helper produces."""
        customization = '{"customization": "default", "max_urls": 10}'
        with tempfile.TemporaryDirectory() as target:
            with mock.patch("condprof.client.CONDPROF_CACHE", target):
                with self.assertRaises(ProfileNotFoundError) as cm:
                    get_profile(
                        target,
                        "linux64",
                        "settled",
                        customization,
                        download_cache=False,
                        run_local=True,
                    )
        expected = get_profile_archive_name("linux64", "settled", customization)
        self.assertTrue(str(cm.exception).endswith(expected), str(cm.exception))


class TestSaveProfileToCache(unittest.TestCase):
    def test_round_trip(self):
        customization = '{"customization": "default", "max_urls": 10}'
        with tempfile.TemporaryDirectory() as root:
            cache = str(Path(root, "cache"))
            profile = str(Path(root, "profile"))
            target = str(Path(root, "target"))
            for path in (cache, profile, target):
                os.makedirs(path)
            for name in ("prefs.js", "user.js"):
                with open(Path(profile, name), "w") as f:
                    f.write('user_pref("test.pref", 1);\n')
            if os.name != "nt":
                Path(profile, "lock").symlink_to("127.0.0.1:+1")

            archive = save_profile_to_cache(
                profile, "linux64", "settled", customization, cache_dir=cache
            )

            self.assertEqual(str(Path(archive).parent), cache)
            self.assertEqual(
                Path(archive).name,
                get_profile_archive_name("linux64", "settled", customization),
            )
            self.assertEqual(os.listdir(cache), [Path(archive).name])

            with mock.patch("condprof.client.CONDPROF_CACHE", cache):
                result = get_profile(
                    target, "linux64", "settled", customization, run_local=True
                )
            self.assertEqual(result, target)
            self.assertTrue(Path(target, "prefs.js").exists())
            self.assertNotIn("lock", os.listdir(target))

    def test_local_lookup_without_download_cache_keeps_the_cache(self):
        with tempfile.TemporaryDirectory() as root:
            cache = str(Path(root, "cache"))
            profile = str(Path(root, "profile"))
            target = str(Path(root, "target"))
            for path in (cache, profile, target):
                os.makedirs(path)
            with open(Path(profile, "prefs.js"), "w") as f:
                f.write('user_pref("test.pref", 1);\n')
            archives = {
                save_profile_to_cache(profile, "linux64", "settled", name, cache)
                for name in ("default", "other")
            }

            with mock.patch("condprof.client.CONDPROF_CACHE", cache):
                get_profile(
                    target,
                    "linux64",
                    "settled",
                    "default",
                    download_cache=False,
                    run_local=True,
                )
            self.assertEqual(
                {str(Path(cache, name)) for name in os.listdir(cache)}, archives
            )

    def test_failed_write_leaves_no_file_behind(self):
        with tempfile.TemporaryDirectory() as root:
            cache = str(Path(root, "cache"))
            profile = str(Path(root, "profile"))
            os.makedirs(profile)
            with mock.patch("condprof.client.tarfile.open", side_effect=OSError):
                with self.assertRaises(OSError):
                    save_profile_to_cache(
                        profile, "linux64", "settled", "default", cache
                    )
            self.assertEqual(os.listdir(cache), [])


if __name__ == "__main__":
    mozunit.main()
