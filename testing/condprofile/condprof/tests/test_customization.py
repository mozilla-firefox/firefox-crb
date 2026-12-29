# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import json
import unittest
from pathlib import Path

import mozunit
import pytest

from condprof import customization
from condprof.customization import apply_overrides, get_customization


def test_get_customizations_lists_bundled_files():
    names = sorted(Path(path).name for path in customization.get_customizations())
    assert names == [
        "default.json",
        "qm_init.json",
        "qm_use.json",
        "webext.json",
        "youtube.json",
    ]


def test_find_customization_by_name():
    assert customization.find_customization("default") == (
        str(customization.HERE / "default.json"),
        None,
    )
    assert customization.find_customization("missing") == (None, None)


def test_find_customization_by_path(tmp_path):
    custom = tmp_path / "mine.json"
    custom.write_text("{}")
    assert customization.find_customization(str(custom)) == (str(custom), None)
    assert customization.find_customization(str(tmp_path / "mine")) == (
        str(custom),
        None,
    )


def test_find_customization_accepts_json_longer_than_a_file_name():
    overrides = {"prefs": {f"test.pref{i}": i for i in range(30)}}
    path, spec = customization.find_customization(
        json.dumps({"customization": "default", **overrides})
    )
    assert path == str(customization.HERE / "default.json")
    assert spec == {"globs": overrides, "overrides": {}}


def test_get_customization_loads_by_name_or_path_and_raises_if_missing(tmp_path):
    assert customization.get_customization("default")["name"] == "default"
    custom = tmp_path / "mine.json"
    custom.write_text(json.dumps({"name": "mine"}))
    assert customization.get_customization(str(custom)) == {"name": "mine"}
    with pytest.raises(OSError, match="missing"):
        customization.get_customization("missing")


HERE = Path(__file__).parent
CUSTOMIZATIONS = HERE.parent / "customization"
FIXTURE_PATH = str(HERE / "fixtures" / "test_base.json")


def _base(name):
    with open(CUSTOMIZATIONS / f"{name}.json") as f:
        return json.load(f)


def _fixture():
    with open(FIXTURE_PATH) as f:
        return json.load(f)


def _override_json(**overrides):
    """Build a JSON override string using the test fixture as the base."""
    obj = {"customization": FIXTURE_PATH}
    obj.update(overrides)
    return json.dumps(obj)


class TestCustomization(unittest.TestCase):
    """Overrides are resolved from a flat JSON object.

    A key containing "/" is an exact dpath; a key without one is glob-matched
    against every leaf and only creates a top-level key when nothing matches.
    That fallback is silent, so these tests assert that each override shape
    actually changes the customization and leaves no stray top-level keys --
    an override that lands in a stray key is a test that measures nothing.
    """

    def assertNoStrayKeys(self, customized, base):
        if isinstance(base, str):
            base_keys = set(_base(base))
        else:
            base_keys = set(base)
        stray = set(customized) - base_keys
        self.assertEqual(stray, set(), f"override landed in stray keys: {stray}")

    def test_plain_name(self):
        self.assertEqual(get_customization("default"), _base("default"))

    def test_missing_name_raises(self):
        with self.assertRaises(OSError):
            get_customization("no-such-customization")

    def test_explicit_base(self):
        customized = get_customization('{"customization": "default"}')
        self.assertEqual(customized, _base("default"))

    def test_path_based_customization(self):
        customized = get_customization(FIXTURE_PATH)
        self.assertEqual(customized, _fixture())

    def test_exact_dpath_override(self):
        customized = get_customization(
            _override_json(**{"scenario/0/full/flag_a": True})
        )
        self.assertIs(customized["scenario"][0]["full"]["flag_a"], True)
        self.assertNoStrayKeys(customized, _fixture())

    def test_glob_override_of_scenario_step_key(self):
        customized = get_customization(_override_json(flag_a=True))
        self.assertIs(customized["scenario"][0]["full"]["flag_a"], True)
        self.assertNoStrayKeys(customized, _fixture())

    def test_glob_override_max_urls(self):
        customized = get_customization(_override_json(max_urls=100))
        self.assertEqual(customized["scenario"][0]["full"]["max_urls"], 100)
        self.assertNoStrayKeys(customized, _fixture())

    def test_glob_override_delete_after_build(self):
        customized = get_customization(
            _override_json(delete_after_build=["storage.sqlite"])
        )
        # The glob replaces every matching leaf, so both the customization-level
        # list and the step's list change.
        self.assertEqual(customized["delete_after_build"], ["storage.sqlite"])
        self.assertEqual(
            customized["scenario"][0]["full"]["delete_after_build"], ["storage.sqlite"]
        )
        self.assertNoStrayKeys(customized, _fixture())

    def test_multiple_glob_overrides(self):
        customized = get_customization(_override_json(max_urls=100, flag_a=True))
        step = customized["scenario"][0]["full"]
        self.assertEqual(step["max_urls"], 100)
        self.assertIs(step["flag_a"], True)
        self.assertNoStrayKeys(customized, _fixture())

    def test_glob_sets_every_matching_leaf(self):
        vanilla = {"a": {"x": 1}, "b": {"c": {"x": 2}}, "x": 3}
        customized = apply_overrides(vanilla, {"globs": {"x": 99}, "overrides": {}})
        self.assertEqual(customized, {"a": {"x": 99}, "b": {"c": {"x": 99}}, "x": 99})

    def test_scenario_override_inherits_base_defaults(self):
        base = _fixture()
        base_opts = base["scenario"][0]["full"]
        customized = get_customization(
            _override_json(**{"scenario": [{"full": {}}, {"full": {"flag_a": True}}]})
        )
        self.assertEqual(customized["scenario"][0]["full"], base_opts)
        self.assertEqual(
            customized["scenario"][1]["full"], {**base_opts, "flag_a": True}
        )
        self.assertNoStrayKeys(customized, _fixture())

    def test_pref_override_exact_dpath(self):
        customized = get_customization(_override_json(**{"prefs/some.pref.timeout": 0}))
        self.assertEqual(customized["prefs"]["some.pref.timeout"], 0)
        self.assertNoStrayKeys(customized, _fixture())

    def test_pref_override_glob(self):
        customized = get_customization(_override_json(**{"some.pref.timeout": 0}))
        self.assertEqual(customized["prefs"]["some.pref.timeout"], 0)
        self.assertNoStrayKeys(customized, _fixture())

    def test_override_does_not_mutate_base(self):
        before = _fixture()
        get_customization(_override_json(**{"scenario/0/full/flag_a": True}))
        self.assertEqual(_fixture(), before)

    def test_keep_cache_default(self):
        customized = get_customization(FIXTURE_PATH)
        self.assertIs(customized["keep_cache"], False)

    def test_keep_cache_override(self):
        customized = get_customization(_override_json(keep_cache=True))
        self.assertIs(customized["keep_cache"], True)
        self.assertNoStrayKeys(customized, _fixture())

    def test_glob_null_deletes_every_matching_leaf(self):
        customized = get_customization(_override_json(delete_after_build=None))
        self.assertNotIn("delete_after_build", customized)
        self.assertNotIn("delete_after_build", customized["scenario"][0]["full"])
        self.assertNoStrayKeys(customized, _fixture())

    def test_exact_dpath_null_deletes_one_leaf(self):
        customized = get_customization(
            _override_json(**{"scenario/0/full/flag_a": None})
        )
        self.assertNotIn("flag_a", customized["scenario"][0]["full"])
        self.assertEqual(customized["prefs"], _fixture()["prefs"])

    def test_null_override_without_match_is_ignored(self):
        customized = get_customization(_override_json(no_such_option=None))
        self.assertEqual(customized, _fixture())

    def test_object_override_merges_leaves(self):
        customized = get_customization(
            _override_json(prefs={"some.pref.timeout": 0, "some.pref.new": 1})
        )
        self.assertEqual(
            customized["prefs"],
            {"some.pref.enabled": True, "some.pref.timeout": 0, "some.pref.new": 1},
        )
        self.assertNoStrayKeys(customized, _fixture())

    def test_exact_dpath_object_override_merges_leaves(self):
        customized = get_customization(
            _override_json(**{"scenario/0/full": {"max_urls": 7}})
        )
        self.assertEqual(
            customized["scenario"][0]["full"],
            {**_fixture()["scenario"][0]["full"], "max_urls": 7},
        )

    def test_scalar_over_an_object_is_an_error(self):
        with self.assertRaises(ValueError):
            get_customization(_override_json(prefs=1))

    def test_unmatched_glob_creates_stray_key(self):
        customized = get_customization(_override_json(no_such_option=True))
        self.assertEqual(customized["scenario"], _fixture()["scenario"])
        self.assertIn("no_such_option", customized)


if __name__ == "__main__":
    mozunit.main()
