# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import pytest
from mozunit import main
from taskcluster.exceptions import TaskclusterRestFailure
from taskgraph.task import Task

from gecko_taskgraph.test.conftest import FakeParameters
from gecko_taskgraph.transforms.build import (
    _find_previous_push_task,
    collapse_unified_builds,
    disable_clang_plugins,
    find_bolt_profile_task,
    resolve_keyed_by_project,
    use_bolt_profile,
    use_profile_data,
)
from gecko_taskgraph.transforms.build import use_artifact as use_artifact_transform


def unified_build():
    return {
        "name": "macosx64-shippable/opt",
        "attributes": {"shippable": True},
        "index": {"job-name": "macosx64-opt"},
        "worker": {"env": {}, "max-run-time": 1800},
        "mozconfig": None,
        "run": {"job-script": "taskcluster/scripts/misc/unify.sh"},
        "dependencies": {
            "x64": "build-macosx64-x64-shippable/opt",
            "aarch64": "build-macosx64-aarch64-shippable/opt",
        },
        "fetches": {
            "x64": [{"artifact": "target.dmg", "dest": "x64"}],
            "aarch64": [{"artifact": "target.dmg", "dest": "aarch64"}],
        },
    }


def opt_build():
    return {
        "name": "build-linux64/opt",
        "worker": {"env": {}},
    }


def debug_build():
    dbg_build = opt_build()
    platform, _, kind = dbg_build["name"].rpartition("/")
    assert kind == "opt"
    dbg_build["name"] = "/".join((platform, "debug"))
    return dbg_build


def per_arch_build(arch, package_tests=True):
    env = {"MOZ_AUTOMATION_PACKAGE_TESTS": "1"} if package_tests else {}
    return {
        "name": f"macosx64-{arch}-shippable/opt",
        "attributes": {},
        "index": {"job-name": f"macosx64-{arch}-opt"},
        "worker": {"env": env, "max-run-time": 7200},
        "mozconfig": {"variant": "nightly"},
        "run": {"config": ["builds/releng_base_mac_64_cross_builds.py"]},
        "fetches": {"toolchain": ["linux64-clang"]},
    }


def run(run_transform, use_artifact, package_tests=True):
    jobs = [
        per_arch_build("x64", package_tests),
        per_arch_build("aarch64", package_tests),
        unified_build(),
    ]
    params = FakeParameters({
        "try_task_config": {"use-artifact-builds": use_artifact},
    })
    return list(
        run_transform(collapse_unified_builds, jobs, kind="build", params=params)
    )[-1]


def test_collapse_unified_build(run_transform):
    job = run(run_transform, use_artifact=True)
    assert "dependencies" not in job
    assert "job-script" not in job["run"]
    assert job["run"]["config"] == ["builds/releng_base_mac_64_cross_builds.py"]
    assert job["fetches"] == {"toolchain": ["linux64-clang"]}
    assert job["worker"]["env"]["MOZ_AUTOMATION_PACKAGE_TESTS"] == "1"
    assert job["worker"]["max-run-time"] == 7200
    assert job["mozconfig"] == {"variant": "nightly"}


def run_disable_clang_plugins(run_transform):
    jobs = [
        opt_build(),
        debug_build(),
    ]
    return list(run_transform(disable_clang_plugins, jobs, kind="build"))


def test_disable_clang_plugins(run_transform):
    jobs = run_disable_clang_plugins(run_transform)
    for job in jobs:
        worker_env = job["worker"]["env"]
        if job["name"].endswith("/opt"):
            assert "DISABLE_CLANG_PLUGIN" in worker_env, job
        elif job["name"].endswith("/debug"):
            assert "DISABLE_CLANG_PLUGIN" not in worker_env, job
        else:
            assert False, "unsupported configuration for that test"


@pytest.mark.parametrize(
    "use_artifact,package_tests",
    (
        pytest.param(False, True, id="artifact-builds-disabled"),
        pytest.param(True, False, id="tests-not-packaged"),
    ),
)
def test_unified_build_left_alone(run_transform, use_artifact, package_tests):
    job = run(run_transform, use_artifact, package_tests)
    assert job == unified_build()


def linux_build():
    return {
        "name": "linux64/opt",
        "attributes": {},
        "index": {"job-name": "linux64-opt"},
        "treeherder": {"symbol": "B"},
        "worker": {"env": {"MOZ_AUTOMATION_PACKAGE_TESTS": "1"}},
        "use-sccache": True,
        "fetches": {
            "toolchain": [
                "linux64-clang",
                "linux64-rust",
                "linux64-rust-size",
                "linux64-node",
                "linux64-sccache",
                "sysroot-x86_64-linux-gnu",
                "onnxruntime-x86_64-linux-gnu",
            ],
            "fetch": ["windows-rs"],
        },
    }


@pytest.mark.parametrize("use_artifact", (True, False))
def test_use_artifact_toolchains(run_transform, use_artifact):
    params = FakeParameters({
        "try_task_config": {"use-artifact-builds": use_artifact},
    })
    [job] = run_transform(
        use_artifact_transform, [linux_build()], kind="build", params=params
    )
    if use_artifact:
        assert job["use-sccache"] is False
        assert job["fetches"]["toolchain"] == ["linux64-node"]
        assert job["fetches"]["fetch"] == []
        assert job["worker"]["env"]["USE_ARTIFACT"] == "1"
    else:
        assert job == linux_build()
    assert "MOZ_ARTIFACT_JOB" not in job["worker"]["env"]


def run_use_artifact(run_transform, job):
    params = FakeParameters({
        "try_task_config": {"use-artifact-builds": True},
    })
    [job] = run_transform(use_artifact_transform, [job], kind="build", params=params)
    return job


@pytest.mark.parametrize(
    "job_name",
    (
        "linux64-asan-opt",
        "linux64-tsan-opt",
        "win64-asan-opt",
    ),
)
def test_use_artifact_sanitizer(run_transform, job_name):
    build = linux_build()
    build["index"]["job-name"] = job_name
    job = run_use_artifact(run_transform, build)
    assert job["attributes"]["artifact-build"] is True
    assert job["treeherder"]["symbol"] == "Ba"
    assert job["worker"]["env"]["USE_ARTIFACT"] == "1"
    assert job["worker"]["env"]["MOZ_ARTIFACT_JOB"] == job_name


def test_use_artifact_no_full_crashsymbols(run_transform):
    build = linux_build()
    build["attributes"]["enable-full-crashsymbols"] = True
    job = run_use_artifact(run_transform, build)
    assert "enable-full-crashsymbols" not in job["attributes"]


def test_use_artifact_fuzzing_left_alone(run_transform):
    build = linux_build()
    build["index"]["job-name"] = "linux64-fuzzing-asan-opt"
    job = run_use_artifact(run_transform, build)
    assert "artifact-build" not in job["attributes"]
    assert "USE_ARTIFACT" not in job["worker"]["env"]


def keyed_by_project_build():
    return {
        "name": "linux64-enterprise/opt",
        "treeherder": {
            "tier": {
                "by-project": {
                    "enterprise-firefox": 1,
                    "enterprise-firefox-try": 1,
                    "default": 2,
                }
            }
        },
        "optimization": {
            "by-project": {
                "enterprise-firefox": None,
                "enterprise-firefox-try": None,
                "default": {"skip-unless-expanded": None},
            }
        },
        "worker": {
            "env": {
                "MOZ_AUTOMATION_PACKAGE_TESTS": {
                    "by-project": {
                        "enterprise-firefox": "1",
                        "enterprise-firefox-try": "1",
                        "default": None,
                    }
                },
                "MOZ_ENABLE_FULL_SYMBOLS": "1",
            }
        },
    }


@pytest.mark.parametrize(
    "project,expected",
    (
        pytest.param(
            "enterprise-firefox",
            {
                "name": "linux64-enterprise/opt",
                "treeherder": {"tier": 1},
                "worker": {
                    "env": {
                        "MOZ_AUTOMATION_PACKAGE_TESTS": "1",
                        "MOZ_ENABLE_FULL_SYMBOLS": "1",
                    }
                },
            },
            id="enterprise-firefox",
        ),
        pytest.param(
            "enterprise-firefox-try",
            {
                "name": "linux64-enterprise/opt",
                "treeherder": {"tier": 1},
                "worker": {
                    "env": {
                        "MOZ_AUTOMATION_PACKAGE_TESTS": "1",
                        "MOZ_ENABLE_FULL_SYMBOLS": "1",
                    }
                },
            },
            id="enterprise-firefox-try",
        ),
        pytest.param(
            "mozilla-central",
            {
                "name": "linux64-enterprise/opt",
                "treeherder": {"tier": 2},
                "optimization": {"skip-unless-expanded": None},
                "worker": {"env": {"MOZ_ENABLE_FULL_SYMBOLS": "1"}},
            },
            id="mozilla-central",
        ),
    ),
)
def test_resolve_keyed_by_project(run_transform, project, expected):
    [job] = run_transform(
        resolve_keyed_by_project,
        [keyed_by_project_build()],
        kind="build",
        params=FakeParameters({"project": project}),
    )
    assert job == expected


def test_resolve_keyed_by_project_keeps_unkeyed_null(run_transform):
    [job] = run_transform(
        resolve_keyed_by_project,
        [{"name": "searchfox", "optimization": None}],
        kind="build",
        params=FakeParameters({"project": "mozilla-central"}),
    )
    assert job == {"name": "searchfox", "optimization": None}


BOLT_INDEX = "gecko.v2.mozilla-central.revision.abcdef.firefox.linux64-bolt-profile"
NOT_FOUND = TaskclusterRestFailure("Indexed task not found", None, status_code=404)


def run_use_bolt_profile(
    run_transform,
    monkeypatch,
    use_bolt_profile_value,
    find_task_id,
    get_artifact=None,
    project="mozilla-central",
    tasks_for="hg-push",
    name=None,
    bolt_profile_of=None,
    **attributes,
):
    find_bolt_profile_task.cache_clear()
    _find_previous_push_task.cache_clear()
    monkeypatch.setattr("gecko_taskgraph.transforms.build.find_task_id", find_task_id)
    monkeypatch.setattr("gecko_taskgraph.transforms.build.get_artifact", get_artifact)
    build = linux_build()
    if name:
        build["name"] = name
    if bolt_profile_of:
        build["bolt-profile-of"] = bolt_profile_of
    build["attributes"].update(attributes)
    build["use-bolt-profile"] = use_bolt_profile_value
    [job] = run_transform(
        use_bolt_profile,
        [build],
        kind="build",
        params=FakeParameters({
            "project": project,
            "pushlog_id": "100",
            "tasks_for": tasks_for,
        }),
    )
    assert "use-bolt-profile" not in job
    return job["worker"]["env"].get("MOZ_BOLT_PROFILE_TASK_ID")


def test_use_bolt_profile_index(run_transform, monkeypatch):
    task_id = run_use_bolt_profile(
        run_transform, monkeypatch, BOLT_INDEX, lambda path: "abc"
    )
    assert task_id == "abc"


def test_use_bolt_profile_missing_index(run_transform, monkeypatch):
    def find_task_id(path):
        raise NOT_FOUND

    assert (
        run_use_bolt_profile(run_transform, monkeypatch, BOLT_INDEX, find_task_id) == ""
    )


def test_use_bolt_profile_index_error(run_transform, monkeypatch):
    def find_task_id(path):
        raise TaskclusterRestFailure("Internal error", None, status_code=500)

    with pytest.raises(TaskclusterRestFailure):
        run_use_bolt_profile(run_transform, monkeypatch, BOLT_INDEX, find_task_id)


def previous_pushes(graphs):
    """Fake find_task_id and get_artifact for the decision tasks of `graphs`,
    which maps pushlog ids to the label-to-taskid of their graph."""

    def find_task_id(path):
        pushlog_id = int(path.split(".")[4])
        assert (
            path == f"test-domain.v2.mozilla-central.pushlog-id.{pushlog_id}.decision"
        )
        if pushlog_id not in graphs:
            raise NOT_FOUND
        return f"decision-{pushlog_id}"

    def get_artifact(task_id, path):
        assert path == "public/label-to-taskid.json"
        return graphs[int(task_id.removeprefix("decision-"))]

    return find_task_id, get_artifact


@pytest.mark.parametrize(
    "graphs,expected",
    (
        pytest.param({99: {"bolt-profile-linux64/opt": "p99"}}, "p99", id="previous"),
        pytest.param(
            {
                99: {"build-linux64/opt": "b99"},
                97: {"bolt-profile-linux64/opt": "p97"},
            },
            "p97",
            id="older",
        ),
        pytest.param({94: {"bolt-profile-linux64/opt": "p94"}}, "", id="too-old"),
        pytest.param({100: {"bolt-profile-linux64/opt": "p100"}}, "", id="current"),
    ),
)
def test_use_bolt_profile_previous_push(run_transform, monkeypatch, graphs, expected):
    task_id = run_use_bolt_profile(
        run_transform,
        monkeypatch,
        {"by-project": {"mozilla-central": "previous-push", "default": None}},
        *previous_pushes(graphs),
    )
    assert task_id == expected


def test_use_bolt_profile_cron(run_transform, monkeypatch):
    task_id = run_use_bolt_profile(
        run_transform,
        monkeypatch,
        "previous-push",
        *previous_pushes({
            100: {"bolt-profile-linux64/opt": "p100"},
            99: {"bolt-profile-linux64/opt": "p99"},
        }),
        tasks_for="cron",
    )
    assert task_id == "p100"


def test_find_previous_push_task_completed(monkeypatch):
    find_task_id, get_artifact = previous_pushes({
        100: {"generate-cs-profile-win64/opt": "missing"},
        99: {"generate-cs-profile-win64/opt": "running"},
        98: {"generate-cs-profile-win64/opt": "done"},
    })

    def status_task(task_id):
        if task_id == "missing":
            raise NOT_FOUND
        return {"state": "completed" if task_id == "done" else "running"}

    monkeypatch.setattr("gecko_taskgraph.transforms.build.find_task_id", find_task_id)
    monkeypatch.setattr("gecko_taskgraph.transforms.build.get_artifact", get_artifact)
    monkeypatch.setattr("gecko_taskgraph.transforms.build.status_task", status_task)
    _find_previous_push_task.cache_clear()
    args = ("test-domain", "mozilla-central", 100, "generate-cs-profile-win64/opt")
    assert _find_previous_push_task(*args, False) == "missing"
    assert _find_previous_push_task(*args, True) == "done"


def test_use_bolt_profile_reproduced(run_transform, monkeypatch):
    task_id = run_use_bolt_profile(
        run_transform,
        monkeypatch,
        "previous-push",
        *previous_pushes({99: {"bolt-profile-linux64/opt": "p99"}}),
        name="linux64-reproduced/opt",
        bolt_profile_of="linux64/opt",
    )
    assert task_id == "p99"


def test_use_bolt_profile_same_push(run_transform, monkeypatch):
    find_bolt_profile_task.cache_clear()
    build = linux_build()
    build["use-bolt-profile"] = {
        "by-project": {"mozilla-beta": "same-push", "default": None}
    }
    build["bolt-profile-of"] = "linux64-shippable/opt"
    [job] = run_transform(
        use_bolt_profile,
        [build],
        kind="build",
        params=FakeParameters({
            "project": "mozilla-beta",
            "pushlog_id": "100",
            "tasks_for": "hg-push",
        }),
    )
    assert job["dependencies"] == {
        "bolt-profile": "bolt-input-profile-linux64-shippable/opt"
    }
    assert job["worker"]["env"]["MOZ_BOLT_PROFILE_TASK_ID"] == {
        "task-reference": "<bolt-profile>"
    }


def test_use_bolt_profile_other_project(run_transform, monkeypatch):
    task_id = run_use_bolt_profile(
        run_transform,
        monkeypatch,
        {"by-project": {"mozilla-central": "previous-push", "default": None}},
        *previous_pushes({99: {"bolt-profile-linux64/opt": "p99"}}),
        project="autoland",
    )
    assert task_id is None


def test_use_bolt_profile_artifact_build(run_transform, monkeypatch):
    task_id = run_use_bolt_profile(
        run_transform,
        monkeypatch,
        BOLT_INDEX,
        lambda path: "abc",
        **{"artifact-build": True},
    )
    assert task_id is None


@pytest.mark.parametrize(
    "use_pgo,use_cs_pgo,previous_push,expected,profdata",
    (
        (True, False, False, "generate-profile-win64-shippable/opt", "profdata"),
        (True, True, False, "generate-cs-profile-win64-shippable/opt", "profdata"),
        (
            "win64-shippable/opt",
            True,
            False,
            "generate-cs-profile-win64-shippable/opt",
            "profdata",
        ),
        (True, True, True, "generate-profile-win64-shippable/opt", "profdata-cs"),
    ),
)
def test_use_profile_data(
    monkeypatch, run_transform, use_pgo, use_cs_pgo, previous_push, expected, profdata
):
    monkeypatch.setattr(
        "gecko_taskgraph.transforms.build.worker_type_implementation",
        lambda *args: ("docker-worker", "linux"),
    )
    build = {
        "name": "win64-shippable/opt",
        "attributes": {},
        "worker-type": "b-linux",
        "worker": {"env": {}},
        "use-pgo": use_pgo,
    }
    if use_cs_pgo:
        build["use-cs-pgo"] = True
    params = FakeParameters({"try_task_config": {}})
    generate_profile = Task(
        kind="generate-profile",
        label="generate-profile-win64-shippable/opt",
        attributes={"cs-profile-from-previous-push": previous_push},
        task={},
    )
    [job] = run_transform(
        use_profile_data,
        [build],
        kind="build",
        params=params,
        kind_dependencies_tasks={generate_profile.label: generate_profile},
    )
    assert "use-cs-pgo" not in job
    assert job["dependencies"]["generate-profile"] == expected
    assert job["fetches"]["generate-profile"] == [f"{profdata}.tar.xz"]


if __name__ == "__main__":
    main()
