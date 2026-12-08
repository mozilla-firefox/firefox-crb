# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import json
import os

import mozpack.path as mozpath


def _find_objdir():
    path = os.path.realpath(os.getcwd())
    while True:
        mozinfo = os.path.join(path, "mozinfo.json")
        if os.path.isfile(mozinfo):
            with open(mozinfo, encoding="utf-8") as fh:
                return mozpath.normsep(path), json.load(fh).get("topsrcdir")
        parent = os.path.dirname(path)
        if parent == path:
            return None, None
        path = parent


topsrcdir = mozpath.realpath(mozpath.dirname(mozpath.dirname(__file__)))
topobjdir, objdir_topsrcdir = _find_objdir()
if (
    topobjdir is None
    or topobjdir == topsrcdir
    or objdir_topsrcdir is None
    or mozpath.realpath(objdir_topsrcdir) != topsrcdir
):
    from mozbuild.base import MozbuildObject

    config = MozbuildObject.from_environment()
    topsrcdir = config.topsrcdir
    topobjdir = config.topobjdir

_topobjdir = topobjdir


def _partial_config():
    if "partial_config" not in globals():
        from mozbuild.backend.configenvironment import PartialConfigEnvironment

        globals()["partial_config"] = PartialConfigEnvironment(_topobjdir)
    return globals()["partial_config"]


def __getattr__(name):
    if name == "config":
        from mozbuild.base import MozbuildObject

        value = MozbuildObject.from_environment(cwd=_topobjdir)
    elif name == "partial_config":
        value = _partial_config()
    elif name in ("defines", "substs", "get_dependencies"):
        value = getattr(_partial_config(), name)
    else:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    globals()[name] = value
    return value
