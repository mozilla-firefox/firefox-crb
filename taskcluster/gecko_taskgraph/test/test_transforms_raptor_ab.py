# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import json
from copy import deepcopy

import pytest
from mozunit import main

from gecko_taskgraph.test.conftest import FakeParameters
from gecko_taskgraph.transforms.raptor_ab import interleaved_schedule, transforms
from gecko_taskgraph.util.perftest import use_raptor_ab_script

PLATFORM = "windows11-64-24h2-shippable/opt"
FIREFOX_LABEL = (
    f"test-{PLATFORM}-browsertime-benchmark-firefox-speedometer3-native-profiling"
)
CAR_LABEL = (
    f"test-{PLATFORM}-browsertime-benchmark-custom-car-speedometer3-native-profiling"
)
SHARED_FETCH = {"artifact": "public/build/node.tar.zst", "task": "<node>"}
SYMBOLS_FETCH = {
    "artifact": "public/build/target.crashreporter-symbols.zip",
    "task": "<build>",
}
CAR_FETCH = {
    "artifact": "public/build/car_win64.tar.zst",
    "task": "<toolchain-win64-custom-car>",
}


def make_task(label, app_arguments, fetches, dependencies, attributes=None):
    return {
        "label": label,
        "description": "Raptor speedometer3",
        "attributes": {
            "test_platform": PLATFORM,
            "unittest_variant": None,
            "raptor_try_name": label.split("/opt-")[1],
            **(attributes or {}),
        },
        "run-on-projects": ["autoland-only"],
        "dependencies": dependencies,
        "treeherder": {"symbol": "Btime(sp3-p)"},
        "worker": {
            "max-run-time": 4200,
            "env": {"MOZ_FETCHES": {"task-reference": json.dumps(fetches)}},
            "command": [
                "python3 run-task -- python3 -u mozharness\\scripts\\raptor_script.py "
                f"--cfg windows_config.py {app_arguments} "
                "--browsertime-node $MOZ_FETCHES_DIR/node/node.exe"
            ],
        },
    }


def firefox_task(**kwargs):
    return make_task(
        FIREFOX_LABEL,
        "--app=firefox",
        [SHARED_FETCH, SYMBOLS_FETCH],
        {"build": "build-win64-shippable/opt", "node": "toolchain-node"},
        attributes={"supports_ab_profiles": True, **kwargs},
    )


def car_task():
    return make_task(
        CAR_LABEL,
        "--app=custom-car --browsertime-arg=chrome.args=--enable-benchmarking",
        [SHARED_FETCH, CAR_FETCH],
        {
            "build": "build-win64-shippable/opt",
            "node": "toolchain-node",
            "toolchain-win64-custom-car": "toolchain-win64-custom-car",
        },
    )


def test_adds_vs_car_task(run_transform):
    tasks = list(run_transform(transforms, [firefox_task(), car_task()]))
    assert [t["label"] for t in tasks] == [
        FIREFOX_LABEL,
        CAR_LABEL,
        f"{FIREFOX_LABEL}-vs-custom-car",
    ]
    original, _, task = tasks

    assert "supports_ab_profiles" in original["attributes"]
    assert "supports_ab_profiles" not in task["attributes"]
    assert task["attributes"]["raptor_try_name"].endswith(
        "native-profiling-vs-custom-car"
    )
    assert task["run-on-projects"] == []
    assert task["attributes"]["ab_profiles"]
    assert task["treeherder"]["symbol"] == "Btime(sp3-car-ab)"
    assert task["worker"]["max-run-time"] == 8400
    assert task["worker"]["command"] == [
        original["worker"]["command"][0].replace(
            "\\raptor_script.py", "\\raptor_ab_script.py"
        )
    ]

    fetches = json.loads(task["worker"]["env"]["MOZ_FETCHES"]["task-reference"])
    assert fetches == [SHARED_FETCH, SYMBOLS_FETCH, CAR_FETCH]
    assert task["dependencies"]["toolchain-win64-custom-car"] == (
        "toolchain-win64-custom-car"
    )

    config = json.loads(task["worker"]["env"]["RAPTOR_AB_CONFIG"])
    assert config["runs"]["base"] == {
        "browser": "custom-car",
        "description": "Chromium-as-Release",
        "arguments": [
            "--cfg",
            "windows_config.py",
            "--app=custom-car",
            "--browsertime-arg=chrome.args=--enable-benchmarking",
            "--browsertime-node",
            "$MOZ_FETCHES_DIR/node/node.exe",
        ],
    }
    assert config["runs"]["new"]["browser"] == "firefox"
    assert "arguments" not in config["runs"]["new"]


def test_later_transforms_do_not_leak_into_vs_car_task(run_transform):
    tasks = run_transform(transforms, [firefox_task(), car_task()])
    for task in tasks:
        task.setdefault("routes", []).append("tc-treeherder")
    assert task["routes"] == ["tc-treeherder"]


def test_skips_variants(run_transform):
    tasks = list(
        run_transform(
            transforms, [firefox_task(unittest_variant="headless"), car_task()]
        )
    )
    assert len(tasks) == 2


def test_skips_tasks_without_car_partner(run_transform):
    tasks = list(run_transform(transforms, [firefox_task()]))
    assert len(tasks) == 1


def test_use_raptor_ab_script_in_posix_command():
    command = [
        ["chmod", "+x", "run-task"],
        ["./run-task", "--", "python3", "-u", "mozharness/scripts/raptor_script.py"],
    ]
    assert use_raptor_ab_script(command) == [
        ["chmod", "+x", "run-task"],
        ["./run-task", "--", "python3", "-u", "mozharness/scripts/raptor_ab_script.py"],
    ]


def test_use_raptor_ab_script_needs_raptor_script():
    with pytest.raises(Exception, match="found it 0 times"):
        use_raptor_ab_script(["python3 -u mozharness\\scripts\\raptor_ab_script.py"])


BASE_REVISION = "b" * 40


def linux_task(label_app="firefox"):
    task = make_task(
        f"test-linux2404-64-shippable/opt-browsertime-tp6-{label_app}-amazon",
        f"--app={label_app}",
        [SHARED_FETCH],
        {"build": "build-linux64-shippable/opt"},
        attributes={"test_platform": "linux2404-64-shippable/opt"},
    )
    task["worker"]["command"] = [
        ["./run-task", "--", "python3", "-u", "mozharness/scripts/raptor_script.py"]
    ]
    task["worker"]["env"]["EXTRA_MOZHARNESS_CONFIG"] = {
        "artifact-reference": json.dumps({
            "installer_url": "<build/public/build/target.tar.xz>"
        })
    }
    task["treeherder"]["symbol"] = "Btime(amz)"
    return task


def ab_params(project="try", **settings):
    return FakeParameters({
        "project": project,
        "try_task_config": {
            "env": {
                "PERF_AB_SAME_DEVICE_CONFIG": json.dumps({
                    "base_revision": BASE_REVISION,
                    "base_project": "try",
                    **settings,
                })
            }
        },
    })


def test_interleaved_schedule():
    assert interleaved_schedule(3) == [
        "base",
        "new",
        "new",
        "base",
        "base",
        "new",
    ]


def test_interleaved_ab_from_try_config(run_transform):
    original = linux_task()
    original_command = deepcopy(original["worker"]["command"])
    tasks = list(
        run_transform(
            transforms,
            [original],
            params=ab_params(rounds=4, page_cycles=5),
        )
    )
    assert len(tasks) == 1
    task = tasks[0]
    assert task["label"] == original["label"]
    assert task["attributes"]["ab_same_device"]
    assert task["treeherder"]["symbol"] == "Btime(amz-sd)"
    # 4 rounds per side, at most one normal run each, capped at 6 hours.
    assert task["worker"]["max-run-time"] == 6 * 60 * 60
    assert task["worker"]["command"] == use_raptor_ab_script(original_command)
    config = json.loads(task["worker"]["env"]["RAPTOR_AB_CONFIG"])
    assert config["schedule"] == interleaved_schedule(4)
    assert config["round_perf_flags"] == ["page-cycles=5"]
    assert config["runs"]["base"]["base_revision"] == BASE_REVISION
    assert config["runs"]["new"] == {"browser": "firefox", "description": "this push"}


def test_interleaved_ab_full_rounds_get_more_time(run_transform):
    (task,) = run_transform(transforms, [linux_task()], params=ab_params(rounds=2))
    assert task["worker"]["max-run-time"] == 4200 * 4
    config = json.loads(task["worker"]["env"]["RAPTOR_AB_CONFIG"])
    assert config["round_perf_flags"] == []


def test_ab_same_device_browser_cycles(run_transform):
    (task,) = run_transform(
        transforms, [linux_task()], params=ab_params(rounds=2, browser_cycles=2)
    )
    config = json.loads(task["worker"]["env"]["RAPTOR_AB_CONFIG"])
    assert config["round_perf_flags"] == ["browser-cycles=2"]


def test_ab_same_device_long_symbol(run_transform):
    task = linux_task()
    task["treeherder"]["symbol"] = "Btime(ytp-widevine-h264-sfr-long)"
    (task,) = run_transform(transforms, [task], params=ab_params())
    assert task["treeherder"]["symbol"] == "Btime(ytp-widevine-h264-sfr--sd)"


@pytest.mark.parametrize("project", ["autoland", "mozilla-central"])
def test_interleaved_ab_only_on_try(run_transform, project):
    (task,) = run_transform(transforms, [linux_task()], params=ab_params(project))
    assert "RAPTOR_AB_CONFIG" not in task["worker"]["env"]


def test_interleaved_ab_skips_other_browsers(run_transform):
    (task,) = run_transform(transforms, [linux_task("chrome")], params=ab_params())
    assert "RAPTOR_AB_CONFIG" not in task["worker"]["env"]


def android_task(app, test_platform="android-hw-a55-14-0-aarch64-shippable/opt"):
    task = make_task(
        f"test-{test_platform}-browsertime-benchmark-speedometer3-mobile-{app}",
        f"--app={app}",
        [SHARED_FETCH],
        {"signing-apk": "signing-apk-fenix-nightly-simulation"},
        attributes={"test_platform": test_platform},
    )
    task["worker"]["command"] = [
        ["chmod", "+x", "run-task"],
        [
            "./run-task",
            "--",
            "/builds/taskcluster/script.py",
            "bash",
            "./test-linux.sh",
        ],
    ]
    task["worker"]["env"]["MOZHARNESS_SCRIPT"] = "raptor_script.py"
    task["worker"]["env"]["EXTRA_MOZHARNESS_CONFIG"] = {
        "artifact-reference": json.dumps({
            "installer_url": "<signing-apk/public/build/target.arm64-v8a.apk>"
        })
    }
    task["treeherder"]["symbol"] = "Btime(sp3)"
    return task


@pytest.mark.parametrize("app", ["fenix", "geckoview"])
def test_interleaved_ab_on_android_hardware(run_transform, app):
    (task,) = run_transform(transforms, [android_task(app)], params=ab_params())
    assert task["attributes"]["ab_same_device"]
    assert task["worker"]["env"]["MOZHARNESS_SCRIPT"] == "raptor_ab_script.py"
    assert task["worker"]["command"] == android_task(app)["worker"]["command"]


@pytest.mark.parametrize(
    "app, test_platform",
    [
        ("chrome-m", "android-hw-a55-14-0-aarch64-shippable/opt"),
        ("refbrow", "android-hw-a55-14-0-aarch64-shippable/opt"),
        ("fenix", "android-em-14-arm64-shippable/opt"),
    ],
)
def test_interleaved_ab_skips_unsupported_android_tasks(
    run_transform, app, test_platform
):
    (task,) = run_transform(
        transforms, [android_task(app, test_platform)], params=ab_params()
    )
    assert "RAPTOR_AB_CONFIG" not in task["worker"]["env"]


if __name__ == "__main__":
    main()
