# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""
Derive the tasks collecting the BOLT profile of a push from its shippable
builds, for the builds that use the profile of their own push.
"""

from taskgraph.transforms.base import TransformSequence
from taskgraph.util.schema import resolve_keyed_by

from gecko_taskgraph.transforms.reproducible import DROPPED_ATTRIBUTES, DROPPED_ENV

input_build = TransformSequence()
input_profile = TransformSequence()


@input_build.add
def make_input_builds(config, tasks):
    """Keep the builds that use the profile of their own push, as builds
    without a profile, that aren't shippable."""
    for task in tasks:
        resolve_keyed_by(
            task,
            "use-bolt-profile",
            item_name=task["name"],
            project=config.params["project"],
        )
        if task.pop("use-bolt-profile", None) != "same-push":
            continue
        task["description"] += " (BOLT profile input)"
        attributes = task.setdefault("attributes", {})
        for attr in DROPPED_ATTRIBUTES:
            attributes.pop(attr, None)
        task.pop("index", None)
        env = task["worker"]["env"]
        for var in DROPPED_ENV:
            env.pop(var, None)
        task["treeherder"]["symbol"] = "Bpgo(bolt-B)"
        task["run-on-projects"] = []
        yield task


@input_profile.add
def profile_input_builds(config, tasks):
    """Profile the input build instead of the shippable build."""
    for task in tasks:
        build = f"bolt-input-build-{task['name']}"
        if build not in config.kind_dependencies_tasks:
            continue
        task["dependencies"]["build"] = build
        task.pop("index", None)
        task["treeherder"].update({"symbol": "Bpgo(bolt-P)", "tier": 1})
        task["run-on-projects"] = []
        yield task
