# Any copyright is dedicated to the Public Domain.
# http://creativecommons.org/publicdomain/zero/1.0/

import importlib.util
import json
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace

import pytest
from mozunit import main

TEST_LAB = Path(__file__).resolve().parents[1] / "scripts" / "tests" / "test-lab.py"
SPEC = importlib.util.spec_from_file_location("test_lab", TEST_LAB)
test_lab = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(test_lab)


def discovered_plan(targets):
    return {
        "matrix-0": {
            "app": "/app.apk",
            "test": "/test.apk",
            "junitIgnored": ["class org.mozilla.fenix.Example#ignored"],
            "shards": {"shard-0": targets[::2], "shard-1": targets[1::2]},
        }
    }


def shard_groups(plan):
    return {frozenset(group) for group in plan["matrix-0"]["shards"].values()}


def test_seed_changes_membership_and_replays_independently_of_discovery_order():
    targets = [f"class org.mozilla.fenix.Example#case{index}" for index in range(61)]
    original = discovered_plan(targets)
    first = test_lab.shuffle_shards(deepcopy(original), 647)
    reordered = test_lab.shuffle_shards(discovered_plan(list(reversed(targets))), 647)
    different = test_lab.shuffle_shards(deepcopy(original), 3)

    assert first == reordered
    assert shard_groups(first) != shard_groups(different)
    for plan in (first, different):
        matrix = plan["matrix-0"]
        groups = matrix["shards"].values()
        assert len(groups) == test_lab.SHUFFLE_SHARD_COUNT
        assert max(map(len, groups)) - min(map(len, groups)) <= 1
        assert sorted(target for group in groups for target in group) == sorted(targets)
        for key in ("app", "test", "junitIgnored"):
            assert matrix[key] == original["matrix-0"][key]


def test_auto_seed_is_stable_across_retries_and_varies_by_task():
    assert test_lab.shuffle_seed("auto", "task-one") == test_lab.shuffle_seed(
        "auto", "task-one"
    )
    assert test_lab.shuffle_seed("auto", "task-one") != test_lab.shuffle_seed(
        "auto", "task-two"
    )
    assert test_lab.shuffle_seed("647", None) == 647
    with pytest.raises(ValueError, match="TASK_ID"):
        test_lab.shuffle_seed("auto", None)


@pytest.mark.parametrize("targets", [[], ["class Example#test", "class Example#test"]])
def test_invalid_discovery_results_are_rejected(targets):
    with pytest.raises(ValueError, match="unique test targets"):
        test_lab.shuffle_shards(discovered_plan(targets), 647)


@pytest.fixture
def launch_journeys(monkeypatch, tmp_path):
    calls = []
    plan = discovered_plan([f"class Example#case{i}" for i in range(50)])
    monkeypatch.setattr(test_lab, "ANDROID_TEST", tmp_path)
    results = tmp_path / "artifacts" / "results"
    monkeypatch.setattr(
        test_lab,
        "Worker",
        SimpleNamespace(
            JAVA_BIN=SimpleNamespace(value="java"),
            FLANK_BIN=SimpleNamespace(value="flank.jar"),
            RESULTS_DIR=SimpleNamespace(value=str(results)),
        ),
    )
    monkeypatch.setenv("GOOGLE_PROJECT", "some-project")
    monkeypatch.delenv("FENIX_TAE_SHUFFLE_SEED", raising=False)

    def run_command(command, log_path=None):
        calls.append(command)
        if "--dump-shards" in command:
            (tmp_path / "android_shards.json").write_text(json.dumps(plan))
        return 0

    monkeypatch.setattr(test_lab, "run_command", run_command)

    def launch():
        return test_lab.execute_tests(
            test_lab.FENIX_TAE_JOURNEYS_CONFIG, Path("/app.apk"), Path("/test.apk")
        )

    return launch, calls, results.parent


def test_shuffled_worker_passes_reproducible_custom_groups(
    launch_journeys, monkeypatch
):
    launch, calls, artifacts = launch_journeys
    monkeypatch.setenv("FENIX_TAE_SHUFFLE_SEED", "auto")
    monkeypatch.setenv("TASK_ID", "task-one")
    monkeypatch.setenv("RUN_ID", "0")
    assert launch() == 0
    _, discovery, submission = calls
    plan = artifacts / "FirebaseShuffleShards.json"
    first_plan = plan.read_text()
    submission_seed = f"taeShuffleSeed={test_lab.shuffle_seed('auto', 'task-one')}"

    assert discovery == [*submission[:-2], "--dump-shards"]
    assert submission[-2:] == ["--custom-sharding-json", str(plan)]
    assert submission[submission.index("--environment-variables") + 1].startswith(
        submission_seed + ","
    )

    monkeypatch.setenv("RUN_ID", "1")
    assert launch() == 0
    assert calls[-1] == submission
    assert plan.read_text() == first_plan


def test_ordinary_worker_does_not_plan_or_override_shards(launch_journeys):
    launch, calls, artifacts = launch_journeys
    assert launch() == 0
    _, submission = calls
    assert "--dump-shards" not in submission
    assert "--custom-sharding-json" not in submission
    assert "--no-use-orchestrator" not in submission
    assert not artifacts.exists()


def test_failed_discovery_does_not_submit_a_matrix(
    launch_journeys, monkeypatch, tmp_path
):
    launch, calls, artifacts = launch_journeys
    monkeypatch.setenv("FENIX_TAE_SHUFFLE_SEED", "647")
    (tmp_path / "android_shards.json").write_text(
        json.dumps(discovered_plan(["class Example#stale"]))
    )

    def run_command(command, log_path=None):
        calls.append(command)
        return 20 if "--dump-shards" in command else 0

    monkeypatch.setattr(test_lab, "run_command", run_command)
    assert launch() == 20
    assert len(calls) == 2
    assert "--dump-shards" in calls[-1]
    assert not artifacts.exists()


if __name__ == "__main__":
    main()
