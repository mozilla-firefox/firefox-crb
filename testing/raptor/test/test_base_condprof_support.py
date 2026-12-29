# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import argparse
import json
import sys
import types
from pathlib import Path
from unittest import mock

import mozunit
import pytest

here = Path(__file__).absolute().parent
raptor_dir = str(here.parent / "raptor")
sys.path.insert(0, raptor_dir)

from base_condprof_support import BaseCondprofSupport  # noqa: E402

ORIGIN_PORT = 8771


def make_args(**overrides):
    args = dict(
        app="firefox",
        power_test=False,
        binary="/path/to/firefox",
        browsertime_geckodriver="/path/to/geckodriver",
        device_name=None,
        host="127.0.0.1",
        run_local=True,
        verbose=False,
        obj_path="/obj",
        browsertime_user_args=[],
        is_release_build=False,
    )
    args.update(overrides)
    return argparse.Namespace(**args)


def make_test(**overrides):
    test = {
        "name": "si-clean",
        "conditioned_profile": "qm_init",
        "customization": "qm_init",
        "persistent_profile": "true",
    }
    test.update(overrides)
    return test


def make_cmd(template, *extra):
    return [
        "/path/to/node",
        "/path/to/browsertime.js",
        "--firefox.profileTemplate",
        template,
        *extra,
        "--browsertime.commands",
        "[]",
    ]


@pytest.fixture(autouse=True)
def quiet_logger():
    with mock.patch("logger.logger.RaptorLogger.info"):
        yield


@pytest.fixture
def support():
    instance = BaseCondprofSupport()
    yield instance
    instance.clean_up()


@pytest.fixture
def server():
    return mock.Mock(port=ORIGIN_PORT)


@pytest.fixture
def condprof(tmp_path, server):
    """Fakes the condprof modules the support class imports lazily and
    returns the mocked get_or_build_profile."""
    condprof_dir = tmp_path / "condprof-profile"
    condprof_dir.mkdir()
    (condprof_dir / "prefs.js").write_text('user_pref("from.condprof", 1);\n')
    (condprof_dir / "storage.sqlite").write_text("")

    get_or_build_profile = mock.Mock(return_value=str(condprof_dir))
    runner = types.ModuleType("condprof.runner")
    runner.get_or_build_profile = get_or_build_profile
    scenarii = types.ModuleType("condprof.scenarii")
    scenarii.get_origin_server = lambda name: server if name == "qm_init" else None
    patch = types.ModuleType("condprof.patch")
    package = types.ModuleType("condprof")
    package.patch = patch
    package.runner = runner
    package.scenarii = scenarii
    modules = {
        "condprof": package,
        "condprof.patch": patch,
        "condprof.runner": runner,
        "condprof.scenarii": scenarii,
    }
    with mock.patch.dict(sys.modules, modules):
        yield get_or_build_profile


@pytest.fixture
def template(tmp_path):
    template = tmp_path / "raptor-profile"
    template.mkdir()
    (template / "user.js").write_text('user_pref("from.raptor", 1);\n')
    (template / "prefs.js").write_text('user_pref("from.raptor.prefs", 1);\n')
    (template / "extensions").mkdir()
    (template / "extensions" / "addon.xpi").write_text("xpi")
    # What a template built from another conditioned profile carries, and
    # what must not replace the scenario's files.
    (template / "storage.sqlite").write_text("settled")
    (template / "places.sqlite").write_text("settled")
    (template / "sessionstore-backups").mkdir()
    (template / "sessionstore-backups" / "recovery.jsonlz4").write_text("settled")
    return str(template)


def test_manifest_selects_profile(support, condprof):
    support.setup_test(make_test(), make_args())

    assert support.scenario == "qm_init"
    assert support.customization == "qm_init"
    assert support.persistent_profile
    assert not support.headless
    assert support.reverse_ports == []


def test_manifest_false_disables_persistent_profile(support, condprof):
    support.setup_test(make_test(persistent_profile="false"), make_args())

    assert not support.persistent_profile


def test_missing_scenario_is_an_error(support, condprof):
    with pytest.raises(Exception, match="conditioned_profile"):
        support.setup_test(make_test(conditioned_profile=None), make_args())


def test_cli_name_replaces_customization(support, condprof):
    args = make_args(browsertime_user_args=["condprof.customization=other"])
    support.setup_test(make_test(), args)

    assert support.customization == "other"


def test_cli_json_merges_over_manifest_json(support, condprof):
    manifest = '{"dirty_shutdown": true, "max_urls": 100}'
    args = make_args(browsertime_user_args=['condprof.customization={"max_urls": 50}'])
    support.setup_test(make_test(customization=manifest), args)

    assert json.loads(support.customization) == {
        "dirty_shutdown": True,
        "max_urls": 50,
    }


def test_cli_json_over_name_keeps_the_base(support, condprof):
    args = make_args(browsertime_user_args=['condprof.customization={"max_urls": 50}'])
    support.setup_test(make_test(customization="qm_init"), args)

    assert json.loads(support.customization) == {
        "customization": "qm_init",
        "max_urls": 50,
    }


def test_manifest_overrides_merge_under_the_cli(support, condprof):
    test = make_test(
        customization='{"version": 1, "max_urls": 1000}',
        customization_overrides='{"max_urls": 100, "idle_time_ms": 0}',
    )
    args = make_args(browsertime_user_args=['condprof.customization={"max_urls": 50}'])
    support.setup_test(test, args)

    assert json.loads(support.customization) == {
        "version": 1,
        "max_urls": 50,
        "idle_time_ms": 0,
    }


def test_cli_scenario_and_headless(support, condprof):
    args = make_args(
        browsertime_user_args=["headless=true", "condprof.scenario=qm_use"]
    )
    support.setup_test(make_test(), args)

    assert support.headless
    assert support.scenario == "qm_use"
    assert support.origin_server is None


def test_persistent_profile_command(support, condprof, server, template):
    support.setup_test(make_test(), make_args())
    cmd = make_cmd(template, "--condprof.customization", '{"max_urls": 50}')

    support.modify_command(cmd, make_test())

    assert not any(token.startswith("--condprof.") for token in cmd)
    assert "--firefox.profileTemplate" not in cmd
    profile_args = [t for t in cmd if t.startswith("--firefox.args=-profile=")]
    assert len(profile_args) == 1
    profile_dir = profile_args[0].split("=", 2)[2]
    assert profile_dir == support.profile_dir
    profile = Path(profile_dir)
    assert (profile / "storage.sqlite").read_text() == ""
    assert not (profile / "places.sqlite").exists()
    assert not (profile / "sessionstore-backups").exists()
    assert (profile / "extensions" / "addon.xpi").exists()
    assert "from.raptor" in (profile / "user.js").read_text()
    prefs = (profile / "prefs.js").read_text()
    # The conditioned profile's persisted prefs survive, raptor's come last.
    assert prefs.index("from.condprof") < prefs.index("from.raptor.prefs")
    assert cmd[-2:] == ["--browsertime.commands", "[]"]
    assert not any(token == "--firefox.preference" for token in cmd)

    condprof.assert_called_once()
    call = condprof.call_args
    assert call.args == ("qm_init", "qm_init")
    assert call.kwargs == {
        "firefox": "/path/to/firefox",
        "geckodriver": "/path/to/geckodriver",
        "target_dir": mock.ANY,
        "device_name": None,
        "visible": True,
    }
    server.start.assert_called_once()


def test_template_profile_command(support, condprof, template):
    support.setup_test(make_test(persistent_profile="false"), make_args())
    cmd = make_cmd(template)

    support.modify_command(cmd, make_test())

    index = cmd.index("--firefox.profileTemplate")
    assert cmd[index + 1] == support.profile_dir
    assert cmd[index + 1] != template
    assert not any(token.startswith("--firefox.args=") for token in cmd)


def test_headless_builds_invisibly(support, condprof, template):
    support.setup_test(make_test(), make_args(browsertime_user_args=["headless=true"]))

    support.modify_command(make_cmd(template), make_test())

    assert condprof.call_args.kwargs["visible"] is False


def test_second_command_gets_a_fresh_profile_from_the_same_build(
    support, condprof, server, template
):
    support.setup_test(make_test(), make_args())
    test = make_test()
    support.modify_command(make_cmd(template), test)
    first = support.profile_dir
    # What a run leaves behind in a persistent profile.
    Path(first, "storage.sqlite").write_text("recovered")

    cmd = make_cmd(template)
    support.modify_command(cmd, test)

    assert support.profile_dir != first
    assert f"--firefox.args=-profile={support.profile_dir}" in cmd
    assert Path(support.profile_dir, "storage.sqlite").read_text() == ""
    condprof.assert_called_once()
    server.start.assert_called_once()


def test_clean_up_stops_server_and_removes_profile(support, condprof, server, template):
    support.setup_test(make_test(), make_args())
    support.modify_command(make_cmd(template), make_test())
    profile_dir = support.profile_dir

    support.clean_up()

    server.stop.assert_called_once()
    assert not Path(profile_dir).parent.exists()
    assert not Path(condprof.return_value).exists()
    assert support.profile_dir is None


def test_scenario_without_origins_runs_no_server(support, condprof, template):
    support.setup_test(make_test(conditioned_profile="qm_use"), make_args())

    support.modify_command(make_cmd(template), make_test())
    support.clean_up()

    assert support.origin_server is None
    assert support.reverse_ports == []


def test_android_command(support, condprof, server, template):
    args = make_args(app="geckoview", binary="org.mozilla.geckoview_example")
    support.setup_test(make_test(), args)
    assert support.reverse_ports == [ORIGIN_PORT]
    assert not support.persistent_profile

    cmd = make_cmd(template, "--timeouts.browserStart", "180000")
    support.modify_command(cmd, make_test())

    assert cmd[cmd.index("--firefox.profileTemplate") + 1] == support.profile_dir
    assert not any(token == "--firefox.preference" for token in cmd)
    assert cmd.count("--timeouts.browserStart") == 1
    assert cmd[cmd.index("--timeouts.browserStart") + 1] == "600000"
    server.start.assert_called_once()


def test_android_adds_a_missing_start_timeout(support, condprof, server, template):
    support.setup_test(make_test(), make_args(app="geckoview", binary="app"))
    cmd = make_cmd(template)
    support.modify_command(cmd, make_test())
    assert cmd[cmd.index("--timeouts.browserStart") + 1] == "600000"


def test_android_keeps_a_longer_start_timeout(support, condprof, server, template):
    support.setup_test(make_test(), make_args(app="geckoview", binary="app"))
    cmd = make_cmd(template, "--timeouts.browserStart", "900000")
    support.modify_command(cmd, make_test())
    assert cmd[cmd.index("--timeouts.browserStart") + 1] == "900000"


def test_desktop_leaves_the_start_timeout_alone(support, condprof, template):
    support.setup_test(make_test(), make_args())
    cmd = make_cmd(template, "--timeouts.browserStart", "180000")
    support.modify_command(cmd, make_test())
    assert cmd[cmd.index("--timeouts.browserStart") + 1] == "180000"


def test_deepcopy_shares_the_instance(support):
    from copy import deepcopy

    assert deepcopy(support) is support


if __name__ == "__main__":
    mozunit.main()
