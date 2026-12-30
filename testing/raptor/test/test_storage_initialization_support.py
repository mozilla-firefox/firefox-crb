# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import sys
import types
from pathlib import Path
from unittest import mock

import mozunit
import pytest

here = Path(__file__).absolute().parent
sys.path.insert(0, str(here.parent / "raptor"))
sys.path.insert(0, str(here.parent / "browsertime" / "support-scripts"))

from base_condprof_support import BaseCondprofSupport  # noqa: E402
from storage_initialization import StorageInitialization  # noqa: E402


def _command(scenario):
    customization = types.ModuleType("condprof.customization")
    customization.get_customization = lambda *args, **kwargs: {"scenario": scenario}
    support = StorageInitialization()
    support.customization = "qm_init"
    support.scenario = "qm_init"
    cmd = []
    with mock.patch.dict(sys.modules, {"condprof.customization": customization}):
        with mock.patch.object(BaseCondprofSupport, "modify_command"):
            support.modify_command(cmd, {})
    return dict(zip(cmd[::2], cmd[1::2]))


def test_single_step_sets_origins_and_storage_api():
    assert _command({"qm_init": {"max_urls": 100, "storage_api": "fs"}}) == {
        "--browsertime.expectedOrigins": "100",
        "--browsertime.storageApi": "fs",
    }


def test_steps_take_the_largest_count_and_the_last_storage_api():
    scenario = [
        {"qm_init": {"max_urls": 1000, "storage_api": "ls"}},
        {"other": {}},
        {"qm_init": {"max_urls": 10, "storage_api": "idb"}},
    ]
    assert _command(scenario) == {
        "--browsertime.expectedOrigins": "1000",
        "--browsertime.storageApi": "idb",
    }


def test_defaults_match_the_scenario():
    assert _command({"qm_init": {}}) == {
        "--browsertime.expectedOrigins": "1000",
        "--browsertime.storageApi": "ls",
    }


def test_a_customization_without_qm_init_is_an_error():
    with pytest.raises(Exception, match="has no qm_init step"):
        _command([{"other": {}}])


if __name__ == "__main__":
    mozunit.main()
