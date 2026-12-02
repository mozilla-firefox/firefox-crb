# Any copyright is dedicated to the Public Domain.
# https://creativecommons.org/publicdomain/zero/1.0/
"""
Tests for the raptor test transforms
"""

from types import SimpleNamespace

import mozunit
import pytest

from gecko_taskgraph.transforms.test import raptor


def run_handle_detect_mode(env=None, **test):
    config = SimpleNamespace(params={"try_task_config": {"env": env or {}}})
    test = {
        "app": "firefox",
        "test-platform": "linux2404-64-shippable/opt",
        "max-run-time": 2100,
        **test,
        "mozharness": {
            "script": "raptor_script.py",
            "extra-options": [],
            **test.get("mozharness", {}),
        },
    }
    return next(raptor.handle_detect_mode(config, [test]))


@pytest.mark.parametrize(
    "env, test, expected",
    [
        ({}, {}, 2100),
        ({"MOZ_RAPTOR_DETECT_MODE": "sequence"}, {}, raptor.DETECT_MODE_MAX_RUN_TIME),
        ({"MOZ_RAPTOR_DETECT_MODE": ""}, {}, 2100),
        (
            {},
            {"mozharness": {"extra-options": ["--detect-mode=sequence"]}},
            raptor.DETECT_MODE_MAX_RUN_TIME,
        ),
        (
            {},
            {"mozharness": {"extra-options": ["--detect-mode", "sequence"]}},
            raptor.DETECT_MODE_MAX_RUN_TIME,
        ),
        ({}, {"mozharness": {"extra-options": ["--chimera"]}}, 2100),
        # Tasks that already have more time than that keep it.
        ({"MOZ_RAPTOR_DETECT_MODE": "sequence"}, {"max-run-time": 20000}, 20000),
        # The detect modes are for Firefox desktop only.
        ({"MOZ_RAPTOR_DETECT_MODE": "sequence"}, {"app": "chrome"}, 2100),
        (
            {"MOZ_RAPTOR_DETECT_MODE": "sequence"},
            {"test-platform": "android-hw-a55-14-0-aarch64-shippable/opt"},
            2100,
        ),
    ],
)
def test_detect_mode_max_run_time(env, test, expected):
    assert run_handle_detect_mode(env, **test)["max-run-time"] == expected


@pytest.mark.parametrize(
    "env, test, expected",
    [
        ({}, {}, "raptor_script.py"),
        ({"MOZ_RAPTOR_DETECT_MODE": "sequence"}, {}, raptor.MULTI_BUILD_SCRIPT),
        (
            {},
            {"mozharness": {"extra-options": ["--detect-mode=sequence"]}},
            raptor.MULTI_BUILD_SCRIPT,
        ),
        # The detect modes are for Firefox desktop only.
        ({"MOZ_RAPTOR_DETECT_MODE": "sequence"}, {"app": "chrome"}, "raptor_script.py"),
        # The tasks that profile the browser don't use them.
        (
            {"MOZ_RAPTOR_DETECT_MODE": "sequence"},
            {"mozharness": {"extra-options": ["--etw-profile"]}},
            "raptor_script.py",
        ),
        (
            {"MOZ_RAPTOR_DETECT_MODE": "sequence"},
            {"test-platform": "android-hw-a55-14-0-aarch64-shippable/opt"},
            "raptor_script.py",
        ),
    ],
)
def test_detect_mode_script(env, test, expected):
    assert run_handle_detect_mode(env, **test)["mozharness"]["script"] == expected


def test_detect_mode_without_try_config():
    config = SimpleNamespace(params={})
    test = {
        "app": "firefox",
        "test-platform": "linux2404-64-shippable/opt",
        "max-run-time": 2100,
    }
    assert next(raptor.handle_detect_mode(config, [test]))["max-run-time"] == 2100


if __name__ == "__main__":
    mozunit.main()
