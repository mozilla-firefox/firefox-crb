# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os

from taskgraph.loader.transform import loader as transform_loader
from taskgraph.util.yaml import load_yaml


def loader(kind, path, config, params, loaded_tasks, write_artifacts):
    """Load the tasks named in `from-tasks` from the definitions of the kind
    named in `from-kind`, with its task defaults, so that a kind can derive
    tasks from those of another one without copying their definitions."""
    from_kind = config["from-kind"]
    from_path = os.path.join(os.path.dirname(path), from_kind)
    names = set(config["from-tasks"])
    for task in transform_loader(
        from_kind,
        from_path,
        load_yaml(from_path, "kind.yml"),
        params,
        loaded_tasks,
        write_artifacts,
    ):
        if task["name"] in names:
            yield task
