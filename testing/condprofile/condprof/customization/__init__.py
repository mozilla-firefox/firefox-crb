# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import json
from pathlib import Path

HERE = Path(__file__).parent


def get_customizations():
    for f in HERE.iterdir():
        if not f.name.endswith("json"):
            continue
        yield str(f)


def find_customization(path_or_name):
    if not path_or_name.endswith(".json"):
        path_or_name += ".json"
    if not Path(path_or_name).exists():
        # trying relative
        rpath = HERE / path_or_name
        if not rpath.exists():
            return None
        path_or_name = str(rpath)
    return path_or_name


def get_customization(path_or_name):
    path = find_customization(path_or_name)
    if path is None:
        raise OSError(f"Can't find the customization file {path_or_name!r}")
    with open(path) as f:
        return json.loads(f.read())
