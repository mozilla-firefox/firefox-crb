# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

from types import SimpleNamespace

import pytest
from mozunit import main

from gecko_taskgraph.transforms.test.raptor import (
    SETUP_SMOKE_FILES_CHANGED,
    setup_smoke_schedule,
)


def run(project, test_name):
    config = SimpleNamespace(params={"project": project})
    test = {
        "test-name": test_name,
        "optimization": {"perf-cadence-backstop": None},
    }
    return list(setup_smoke_schedule(config, [test]))[0]


@pytest.mark.parametrize("project", ["autoland", "try"])
@pytest.mark.parametrize(
    "test_name",
    [
        "browsertime-setup-smoke-firefox-speedometer2",
        "browsertime-setup-smoke-mobile-fenix",
    ],
)
def test_setup_smoke_runs_when_setup_files_change(project, test_name):
    test = run(project, test_name)
    assert test["when"] == {"files-changed": SETUP_SMOKE_FILES_CHANGED}


def test_setup_smoke_keeps_perf_cadence_on_mozilla_central():
    test = run("mozilla-central", "browsertime-setup-smoke-firefox-speedometer2")
    assert "when" not in test
    assert test["optimization"] == {"perf-cadence-backstop": None}


def test_other_raptor_tests_are_unchanged():
    test = run("autoland", "browsertime-benchmark-firefox-speedometer3")
    assert "when" not in test


def test_setup_files_cover_the_recent_breakages():
    # bug 2096592 (python_requires) and bug 2097871 (condprof requirements)
    for path in ("testing/condprofile/**", "testing/raptor/requirements*.txt"):
        assert path in SETUP_SMOKE_FILES_CHANGED


if __name__ == "__main__":
    main()
