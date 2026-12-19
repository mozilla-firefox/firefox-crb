# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import pytest
from mozunit import main

from gecko_taskgraph.test.conftest import FakeParameters
from gecko_taskgraph.transforms.bolt import make_input_builds, profile_input_builds

USE_BOLT_PROFILE = {
    "by-project": {
        "mozilla-central": "previous-push",
        "mozilla-beta": "same-push",
        "default": None,
    }
}


def shippable_build():
    return {
        "name": "linux64-shippable/opt",
        "description": "Linux64 Shippable",
        "use-bolt-profile": USE_BOLT_PROFILE,
        "attributes": {"shippable": True, "reproducible": True},
        "index": {"job-name": "linux64-opt", "type": "shippable"},
        "treeherder": {"symbol": "Bpgo(B)"},
        "run-on-projects": ["release"],
        "worker": {
            "env": {"MOZ_AUTOMATION_PACKAGE_TESTS": "1", "SOURCE_DATE_EPOCH": "1"}
        },
    }


@pytest.mark.parametrize(
    "project", ("mozilla-central", "mozilla-release", "autoland", "try")
)
def test_input_build_skipped(run_transform, project):
    assert not list(
        run_transform(
            make_input_builds,
            [shippable_build()],
            params=FakeParameters({"project": project}),
        )
    )


def test_input_build(run_transform):
    [task] = run_transform(
        make_input_builds,
        [shippable_build()],
        params=FakeParameters({"project": "mozilla-beta"}),
    )
    assert task == {
        "name": "linux64-shippable/opt",
        "description": "Linux64 Shippable (BOLT profile input)",
        "attributes": {},
        "treeherder": {"symbol": "Bpgo(bolt-B)"},
        "run-on-projects": [],
        "worker": {"env": {"SOURCE_DATE_EPOCH": "1"}},
    }


def bolt_profile():
    return {
        "name": "linux64-shippable/opt",
        "dependencies": {"build": "build-linux64-shippable/opt"},
        "index": {"job-name": "linux64-bolt-profile"},
        "treeherder": {"symbol": "Bpgo(bolt)", "tier": 2},
        "run-on-projects": ["mozilla-central"],
    }


def test_input_profile(run_transform):
    [task] = run_transform(
        profile_input_builds,
        [bolt_profile()],
        kind_dependencies_tasks={"bolt-input-build-linux64-shippable/opt": None},
    )
    assert task == {
        "name": "linux64-shippable/opt",
        "dependencies": {"build": "bolt-input-build-linux64-shippable/opt"},
        "treeherder": {"symbol": "Bpgo(bolt-P)", "tier": 1},
        "run-on-projects": [],
    }


def test_input_profile_without_input_build(run_transform):
    assert not list(
        run_transform(
            profile_input_builds, [bolt_profile()], kind_dependencies_tasks={}
        )
    )


if __name__ == "__main__":
    main()
