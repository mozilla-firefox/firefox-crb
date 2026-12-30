# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import json
import os
from copy import deepcopy
from functools import partial
from itertools import chain
from pathlib import Path

import dpath

from condprof.util import logger

HERE = Path(__file__).parent


def get_customizations():
    for f in os.listdir(HERE):
        if not f.endswith("json"):
            continue
        yield str(HERE / f)


def _parse_json(maybe_json):
    try:
        return json.loads(maybe_json, strict=True)
    except (json.JSONDecodeError, TypeError):
        return None


def _resolve_path(path_or_name):
    """Resolve a customization name or path to an existing file path."""
    if not path_or_name.endswith(".json"):
        path_or_name += ".json"
    if Path(path_or_name).exists():
        return path_or_name
    # trying relative
    rpath = HERE / path_or_name
    if rpath.exists():
        return str(rpath)
    return None


def _get_default_customization(scenario_name):
    """Return the DEFAULT_CUSTOMIZATION declared by a scenario module.

    The constant is read with `ast` rather than by importing the module:
    importing it pulls in condprof.scenarii, and from there arsenic and the
    rest of the profile-building stack, which callers that only need to
    resolve a customization name (raptor, lint and docs tooling) do not have.
    """
    import ast

    module_path = _scenario_module_path(scenario_name)
    if module_path is None:
        return None
    with open(module_path) as f:
        tree = ast.parse(f.read(), filename=module_path)
    for node in ast.iter_child_nodes(tree):
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if (
                    isinstance(target, ast.Name)
                    and target.id == "DEFAULT_CUSTOMIZATION"
                ):
                    return ast.literal_eval(node.value)
    return None


def _scenario_module_path(scenario_name):
    """Path of the module implementing a scenario registry name.

    Registry names may be aliases, so the `scenarii` dict and the imports in
    condprof/scenarii/__init__.py are read with `ast` to map the name to the
    module that defines its function, again without importing the package.
    """
    import ast

    with open(HERE.parent / "scenarii" / "__init__.py") as f:
        tree = ast.parse(f.read())

    func_to_module = {}
    name_to_func = {}
    for node in ast.iter_child_nodes(tree):
        if isinstance(node, ast.ImportFrom) and node.module:
            for alias in node.names:
                func_to_module[alias.asname or alias.name] = node.module
        elif isinstance(node, ast.Assign) and isinstance(node.value, ast.Dict):
            if any(
                isinstance(t, ast.Name) and t.id == "scenarii" for t in node.targets
            ):
                for key, value in zip(node.value.keys, node.value.values):
                    if isinstance(key, ast.Constant) and isinstance(value, ast.Name):
                        name_to_func[key.value] = value.id

    func = name_to_func.get(scenario_name)
    module = func_to_module.get(func) if func else None
    if module is None:
        return None
    *package, name = module.split(".")
    module_path = HERE.parent.parent.joinpath(*package, name + ".py")
    return str(module_path) if module_path.exists() else None


def _split_overrides(raw_overrides):
    """Split a flat override dict into glob keys and exact dpath keys."""
    globs = {}
    overrides = {}
    for k, v in raw_overrides.items():
        if "/" in k:
            overrides[k] = v
        else:
            globs[k] = v
    return {"globs": globs, "overrides": overrides}


def find_customization(path_or_name_or_json, scenario=None):
    """Resolve a customization identifier to a (path, overrides_spec) tuple.

    The identifier can be:
    - A path to an existing .json file
    - A plain name like "default" (resolved to default.json in this directory)
    - A JSON object with optional "customization" key for the base and
      remaining keys as overrides (keys with "/" are exact dpaths, without
      "/" are glob-matched against all leaves)

    Returns (path, overrides_spec) or (None, None) if not found.
    """
    parsed = _parse_json(path_or_name_or_json)
    if not isinstance(parsed, dict):
        return _resolve_path(path_or_name_or_json), None

    # Extract base customization
    if "customization" in parsed:
        base_name = parsed.pop("customization")
    elif scenario is not None:
        base_name = _get_default_customization(scenario)
        if base_name is None:
            return None, None
    else:
        return None, None

    base_path = _resolve_path(base_name)
    if base_path is None:
        return None, None

    overrides_spec = _split_overrides(parsed) if parsed else None
    return base_path, overrides_spec


def _merge_scenario_steps(base_steps, override_steps):
    """Merge override scenario steps with base step defaults.

    Each override step inherits the options of the first base step with the
    same scenario name.  Keys present in the override take precedence.
    """
    defaults = {}
    for name, opts in chain.from_iterable(map(dict.items, base_steps)):
        if isinstance(opts, dict):
            defaults.setdefault(name, opts)
    return [
        {
            name: {**defaults[name], **opts}
            if name in defaults and isinstance(opts, dict)
            else opts
            for name, opts in step.items()
        }
        for step in override_steps
    ]


def _leaves(key, value):
    """The (path, value) leaves of an override: an object is merged key by
    key, anything else is set as is."""
    if isinstance(value, dict):
        return chain.from_iterable(_leaves(f"{key}/{k}", v) for k, v in value.items())
    return [(key, value)]


def _find(customized, glob, subtrees=False):
    return [
        path
        for path, value in dpath.search(customized, glob, yielded=True)
        if isinstance(value, dict) == subtrees
    ]


def _set(customized, path, value):
    old = dpath.get(customized, path)
    if isinstance(old, list) and isinstance(value, list):
        if all(isinstance(x, dict) for x in chain(old, value)):
            value = _merge_scenario_steps(old, value)
    dpath.set(customized, path, value)


def _apply(customized, path, value, anywhere):
    where = partial(_find, customized)
    glob = "**/" + path if anywhere else path
    if value is None:
        try:
            dpath.delete(customized, glob)
        except dpath.exceptions.PathNotFound:
            logger.warning(f"Override {path!r} deletes nothing: no such key")
        return
    if leaves := where(glob):
        for leaf in leaves:
            _set(customized, leaf, value)
        return
    if where(glob, subtrees=True):
        raise ValueError(
            f"Override {path!r} only matches objects; give it an object to merge"
        )
    parent, _, name = path.rpartition("/")
    parents = where("**/" + parent, subtrees=True) if anywhere and parent else []
    if anywhere and not parents:
        logger.warning(
            f"Override {path!r} matched nothing in the customization; "
            "adding it at the top level"
        )
    for target in [f"{p}/{name}" for p in parents] or [path]:
        dpath.new(customized, target, value)


def apply_overrides(vanilla, overrides_spec):
    """Apply glob and exact dpath overrides to a customization dict.

    Overrides are merged leaf by leaf: an object value only changes the keys
    it names. A glob key sets every matching leaf and, when it matches none,
    creates the leaf in every object matching its parent path. Lists are
    leaves, except that a list of scenario steps inherits, step by step, the
    options of the base step with the same scenario name. Globs are applied
    before exact dpaths, and a None value deletes what it matches.
    """
    customized = deepcopy(vanilla)
    for kind, anywhere in (("globs", True), ("overrides", False)):
        for key, value in overrides_spec.get(kind, {}).items():
            for path, leaf in _leaves(key, value):
                _apply(customized, path, leaf, anywhere)
    return customized


def get_customization(path_or_name_or_json, scenario=None):
    path, overrides_spec = find_customization(path_or_name_or_json, scenario=scenario)
    if path is None:
        raise OSError(f"Can't find the customization file {path_or_name_or_json!r}")
    with open(path) as f:
        vanilla = json.loads(f.read())
    if overrides_spec is not None:
        return apply_overrides(vanilla, overrides_spec)
    return vanilla
