import json
import os
import random

import pytest
from mozharness.mozilla.testing import raptor_ab
from mozunit import main


def test_firefox_vs_custom_car(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    fetches = tmp_path / "fetches"
    fetches.mkdir()
    symbols = fetches / raptor_ab.SYMBOLS_ARTIFACT
    symbols.write_bytes(b"firefox symbols")
    monkeypatch.setenv("MOZ_FETCHES_DIR", str(fetches))
    monkeypatch.setenv(
        "RAPTOR_AB_CONFIG",
        json.dumps({
            "order": ["new", "base"],
            "runs": {
                "base": {"browser": "custom-car", "description": "Chromium"},
                "new": {
                    "browser": "firefox",
                    "description": "Firefox",
                    "arguments": ["--app=firefox"],
                    "task_label": "firefox-task",
                },
            },
        }),
    )
    monkeypatch.setenv(
        "EXTRA_MOZHARNESS_CONFIG", json.dumps({"installer_url": "firefox.zip"})
    )
    calls = []

    def run_raptor(run, side):
        calls.append((run["browser"], side))
        upload = tmp_path / "build" / "blobber_upload_dir"
        upload.mkdir(parents=True)
        (upload / "profile.json").write_text(side)
        return 0

    monkeypatch.setattr(raptor_ab, "run_raptor", run_raptor)

    assert raptor_ab.run_ab_profiles() == 0
    assert calls == [("firefox", "new"), ("custom-car", "base")]
    assert symbols.read_bytes() == b"firefox symbols"
    upload = tmp_path / "build" / "blobber_upload_dir"
    assert (upload / "new" / "profile.json").read_text() == "new"
    assert (upload / "base" / "profile.json").read_text() == "base"
    summary = json.loads((upload / "ab-summary.json").read_text())
    assert summary["completed"] == ["new", "base"]
    assert summary["runs"]["base"]["installer_url"] is None


def test_two_firefox_builds(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    fetches = tmp_path / "fetches"
    fetches.mkdir()
    symbols = fetches / raptor_ab.SYMBOLS_ARTIFACT
    symbols.write_bytes(b"new symbols")
    monkeypatch.setenv("MOZ_FETCHES_DIR", str(fetches))
    monkeypatch.setenv(
        "EXTRA_MOZHARNESS_CONFIG", json.dumps({"installer_url": "new.zip"})
    )
    monkeypatch.setenv(
        "RAPTOR_AB_CONFIG",
        json.dumps({
            "order": ["base", "new"],
            "runs": {
                "base": {
                    "browser": "firefox",
                    "description": "base",
                    "installer_url": "base.zip",
                    "symbols_url": "base-symbols.zip",
                },
                "new": {"browser": "firefox", "description": "new"},
            },
        }),
    )
    monkeypatch.setattr(
        raptor_ab, "download", lambda url, dest: dest.write_bytes(b"base symbols")
    )
    calls = []

    def run_raptor(run, side):
        calls.append((side, symbols.read_bytes()))
        upload = tmp_path / "build" / "blobber_upload_dir"
        upload.mkdir(parents=True)
        (upload / "profile.json").write_text(side)
        return 0

    monkeypatch.setattr(raptor_ab, "run_raptor", run_raptor)
    assert raptor_ab.run_ab_profiles() == 0
    assert calls == [("base", b"base symbols"), ("new", b"new symbols")]
    assert symbols.read_bytes() == b"new symbols"
    upload = tmp_path / "build" / "blobber_upload_dir"
    assert (upload / "base" / "profile.json").read_text() == "base"
    assert (upload / "new" / "profile.json").read_text() == "new"


def test_run_arguments(monkeypatch):
    monkeypatch.setenv("MOZ_FETCHES_DIR", "C:/fetches")
    monkeypatch.setenv("EXTRA_MOZHARNESS_CONFIG", "{}")
    monkeypatch.setattr(
        raptor_ab.sys,
        "argv",
        [os.path.join("scripts", "raptor_ab_script.py"), "--app=custom-car"],
    )
    recorded = []

    def call(command, env):
        recorded.append((command, env))
        return 0

    monkeypatch.setattr(raptor_ab.subprocess, "call", call)
    assert (
        raptor_ab.run_raptor(
            {
                "installer_url": "firefox.zip",
                "arguments": ["--app=firefox", "$MOZ_FETCHES_DIR/node/node.exe"],
                "task_label": "firefox-task",
            },
            "new",
        )
        == 0
    )
    command, env = recorded[0]
    assert command[2:] == [
        os.path.join("scripts", "raptor_script.py"),
        "--app=firefox",
        "C:/fetches/node/node.exe",
        "--perfherder-extra-option=ab-new",
    ]
    assert env["RAPTOR_TASK_LABEL"] == "firefox-task"
    extra_config = json.loads(env["EXTRA_MOZHARNESS_CONFIG"])
    assert extra_config["installer_url"] == "firefox.zip"
    assert extra_config["log_dir"] == os.path.join("logs", "new")


def test_run_without_installer_has_no_extra_option(monkeypatch):
    monkeypatch.setenv("EXTRA_MOZHARNESS_CONFIG", "{}")
    monkeypatch.setattr(
        raptor_ab.sys,
        "argv",
        [os.path.join("scripts", "raptor_ab_script.py"), "--app=firefox"],
    )
    recorded = []

    def call(command, env):
        recorded.append(command)
        return 0

    monkeypatch.setattr(raptor_ab.subprocess, "call", call)
    assert raptor_ab.run_raptor({}, "new") == 0
    assert recorded[0][2:] == [
        os.path.join("scripts", "raptor_script.py"),
        "--app=firefox",
    ]


def test_run_with_cache_dir_keeps_venv_and_condprof_outside_work_dir(monkeypatch):
    monkeypatch.setenv("EXTRA_MOZHARNESS_CONFIG", "{}")
    monkeypatch.delenv("RAPTOR_CONDPROF_CACHE_DIR", raising=False)
    monkeypatch.setattr(
        raptor_ab.sys, "argv", [os.path.join("scripts", "raptor_ab_script.py")]
    )
    envs = []

    def call(command, env):
        envs.append(env)
        return 0

    monkeypatch.setattr(raptor_ab.subprocess, "call", call)
    assert raptor_ab.run_raptor({}, "base", cache_dir="/task/ab-cache") == 0
    assert raptor_ab.run_raptor({}, "new") == 0
    extra_config = json.loads(envs[0]["EXTRA_MOZHARNESS_CONFIG"])
    assert extra_config["virtualenv_path"] == os.path.join("/task/ab-cache", "venv")
    assert envs[0]["RAPTOR_CONDPROF_CACHE_DIR"] == os.path.join(
        "/task/ab-cache", "condprof", "base"
    )
    assert "virtualenv_path" not in json.loads(envs[1]["EXTRA_MOZHARNESS_CONFIG"])
    assert "RAPTOR_CONDPROF_CACHE_DIR" not in envs[1]


BASE_REVISION = "a" * 40
NEW_BUILD = "AAAAAAAAAAAAAAAAAAAAAA"
BASE_BUILD = "BBBBBBBBBBBBBBBBBBBBBB"
QUEUE = "https://tc.example/api/queue/v1"
INSTALLER = "public/build/target.tar.xz"


def interleaved_config(**extra):
    return json.dumps({
        "rounds": 2,
        "round_perf_flags": ["page-cycles=3"],
        "runs": {
            "base": {
                "browser": "firefox",
                "base_revision": BASE_REVISION,
                "base_project": "try",
            },
            "new": {"browser": "firefox", "description": "this push"},
        },
        **extra,
    })


def fake_queue(monkeypatch, base_state="completed"):
    monkeypatch.setenv("TASKCLUSTER_ROOT_URL", "https://tc.example")
    responses = {
        f"{QUEUE}/task/{NEW_BUILD}": {"metadata": {"name": "build-linux64/opt"}},
        "https://tc.example/api/index/v1/task/"
        f"gecko.v2.try.revision.{BASE_REVISION}.taskgraph.decision": {
            "taskId": "decision"
        },
        f"{QUEUE}/task/decision/artifacts/public/label-to-taskid.json": {
            "build-linux64/opt": BASE_BUILD
        },
        f"{QUEUE}/task/{BASE_BUILD}/status": {"status": {"state": base_state}},
    }
    monkeypatch.setattr(raptor_ab, "get_json", responses.get)


def test_resolve_base_run(monkeypatch):
    fake_queue(monkeypatch)
    monkeypatch.setenv(
        "MOZ_FETCHES",
        json.dumps([
            {
                "artifact": "public/build/target.crashreporter-symbols.zip",
                "task": NEW_BUILD,
            }
        ]),
    )
    run = raptor_ab.resolve_base_run(
        {"base_revision": BASE_REVISION, "base_project": "try"},
        f"{QUEUE}/task/{NEW_BUILD}/artifacts/{INSTALLER}",
        wait_minutes=1,
    )
    assert run["installer_url"] == f"{QUEUE}/task/{BASE_BUILD}/artifacts/{INSTALLER}"
    assert run["symbols_url"] == (
        f"{QUEUE}/task/{BASE_BUILD}/artifacts/"
        "public/build/target.crashreporter-symbols.zip"
    )
    assert run["description"] == f"{BASE_REVISION[:12]} (try)"


def test_resolve_base_run_failed_build(monkeypatch):
    fake_queue(monkeypatch, base_state="failed")
    with pytest.raises(Exception, match="is failed"):
        raptor_ab.resolve_base_run(
            {"base_revision": BASE_REVISION},
            f"{QUEUE}/task/{NEW_BUILD}/artifacts/{INSTALLER}",
            wait_minutes=1,
        )


def test_resolve_base_run_rejects_other_trees(monkeypatch):
    with pytest.raises(Exception, match="not allowed"):
        raptor_ab.resolve_base_run(
            {"base_revision": BASE_REVISION, "base_project": "elm"}, "", 1
        )


def test_interleaved_rounds(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    fake_queue(monkeypatch)
    monkeypatch.setenv("MOZ_FETCHES_DIR", str(tmp_path / "fetches"))
    monkeypatch.setenv(
        "EXTRA_MOZHARNESS_CONFIG",
        json.dumps({
            "installer_url": f"{QUEUE}/task/{NEW_BUILD}/artifacts/{INSTALLER}"
        }),
    )
    monkeypatch.setenv("RAPTOR_AB_CONFIG", interleaved_config())
    monkeypatch.setattr(
        raptor_ab, "random_schedule", lambda rounds: ["base", "new", "new", "base"]
    )
    calls = []

    def run_raptor(
        run, side, log_name=None, perf_flags=(), hide_perfherder=False, cache_dir=None
    ):
        calls.append((side, log_name, run.get("installer_url"), perf_flags))
        assert hide_perfherder
        assert cache_dir == str(tmp_path / "ab-cache")
        upload = tmp_path / "build" / "blobber_upload_dir"
        upload.mkdir(parents=True)
        value = 100.0 if side == "base" else 110.0
        (upload / "perfherder-data.json").write_text(
            json.dumps({
                "suites": [
                    {
                        "name": "sp3",
                        "lowerIsBetter": True,
                        "unit": "ms",
                        "subtests": [
                            {
                                "name": "t",
                                "replicates": [value, value + 1, value - 1],
                                "lowerIsBetter": True,
                            }
                        ],
                    }
                ]
            })
        )
        return 0

    monkeypatch.setattr(raptor_ab, "run_raptor", run_raptor)
    assert raptor_ab.run_ab_profiles() == 0

    base_installer = f"{QUEUE}/task/{BASE_BUILD}/artifacts/{INSTALLER}"
    assert calls == [
        ("base", "base-1", base_installer, ["page-cycles=3"]),
        ("new", "new-1", None, ["page-cycles=3"]),
        ("new", "new-2", None, ["page-cycles=3"]),
        ("base", "base-2", base_installer, ["page-cycles=3"]),
    ]
    upload = tmp_path / "build" / "blobber_upload_dir"
    # Nothing that Perfherder would ingest is left behind.
    assert not list(upload.rglob("perfherder-data*.json"))
    assert (upload / "base" / "round-2" / "round-results.json").is_file()
    summary = json.loads((upload / "ab-summary.json").read_text())
    assert summary["completed"] == ["base-1", "new-1", "new-2", "base-2"]
    comparison = json.loads((upload / "ab-comparison.json").read_text())
    result = comparison["sp3/t"]
    assert result["change_percent"] == pytest.approx(10.0)
    assert result["paired_rounds"]["pairs"] == 2
    assert result["verdict"] == "worse"


def test_random_schedule_runs_each_side_once_per_pair_in_either_order():
    rng = random.Random(0)
    schedules = [raptor_ab.random_schedule(3, rng) for _ in range(20)]
    for schedule in schedules:
        pairs = [schedule[i : i + 2] for i in range(0, len(schedule), 2)]
        assert all(sorted(pair) == ["base", "new"] for pair in pairs)
    first = {schedule[0] for schedule in schedules}
    assert first == {"base", "new"}


def test_interleaved_rejects_missing_rounds(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("EXTRA_MOZHARNESS_CONFIG", json.dumps({"installer_url": "x"}))
    config = json.loads(interleaved_config())
    config["rounds"] = 0
    monkeypatch.setenv("RAPTOR_AB_CONFIG", json.dumps(config))
    assert raptor_ab.run_ab_profiles() == 1


def test_interleaved_stops_on_failure(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("MOZ_FETCHES_DIR", str(tmp_path / "fetches"))
    monkeypatch.setenv("EXTRA_MOZHARNESS_CONFIG", json.dumps({"installer_url": "x"}))
    config = json.loads(interleaved_config())
    config["runs"]["base"] = {"browser": "firefox", "installer_url": "base.zip"}
    monkeypatch.setenv("RAPTOR_AB_CONFIG", json.dumps(config))
    monkeypatch.setattr(raptor_ab, "run_raptor", lambda *args, **kwargs: 3)
    assert raptor_ab.run_ab_profiles() == 3
    upload = tmp_path / "build" / "blobber_upload_dir"
    assert json.loads((upload / "ab-summary.json").read_text())["completed"] == []
    assert json.loads((upload / "ab-comparison.json").read_text()) == {}


def test_hidden_perfherder_lines(monkeypatch, capsys):
    monkeypatch.setenv("EXTRA_MOZHARNESS_CONFIG", "{}")
    monkeypatch.setattr(
        raptor_ab.sys, "argv", [os.path.join("scripts", "raptor_ab_script.py")]
    )

    class FakeProcess:
        def __init__(self, command, env, **kwargs):
            self.env = env
            self.stdout = iter(['INFO - PERFHERDER_DATA: {"suites": []}\n', "done\n"])

        def wait(self):
            return 0

    created = []

    def popen(command, env, **kwargs):
        created.append(FakeProcess(command, env, **kwargs))
        return created[-1]

    monkeypatch.setenv("PERF_FLAGS", "gecko-profile")
    monkeypatch.setattr(raptor_ab.subprocess, "Popen", popen)
    assert (
        raptor_ab.run_raptor(
            {},
            "base",
            log_name="base-1",
            perf_flags=["page-cycles=3"],
            hide_perfherder=True,
        )
        == 0
    )
    output = capsys.readouterr().out
    assert "PERFHERDER_DATA" not in output
    assert 'AB_ROUND_RESULTS: {"suites": []}' in output
    assert created[0].env["PERF_FLAGS"] == "gecko-profile page-cycles=3"
    extra_config = json.loads(created[0].env["EXTRA_MOZHARNESS_CONFIG"])
    assert extra_config["log_dir"] == os.path.join("logs", "base-1")


if __name__ == "__main__":
    main()
