# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import argparse
import importlib
import os
import subprocess
import sys

from mozbuild.action_model import (
    Arg,
    ArgGroup,
    InvocationParam,
    ListFile,
    RootedPath,
    loads,
)


class ActionError(Exception):
    pass


def _resolve_path(path, roots, params):
    if path.root not in roots:
        raise ActionError(f"unknown root {path.root!r}")
    relative = path.path
    for name, value in params.items():
        relative = relative.replace(f"{{{name}}}", value)
    return os.path.join(roots[path.root], relative)


def _resolve(element, roots, params):
    if isinstance(element, Arg):
        if element.path is None:
            return [element.text]
        path = _resolve_path(element.path, roots, params)
        return [f"{element.prefix}{path}{element.suffix}"]
    if isinstance(element, ArgGroup):
        return [v for arg in element.args for v in _resolve(arg, roots, params)]
    if isinstance(element, InvocationParam):
        return [params[element.name]]
    if isinstance(element, ListFile):
        return [_resolve_path(element.path, roots, params)]
    raise ActionError(f"unsupported argument {element!r}")


def _bind_params(action, given):
    params = {}
    for param in action.invocation_params:
        if param.name in given:
            params[param.name] = given[param.name]
        elif param.default is not None:
            params[param.name] = param.default
        else:
            raise ActionError(f"parameter {param.name} of {action.id} is not set")
    return params


def run(action, roots, given_params=None):
    params = _bind_params(action, given_params or {})
    os.environ.update(params)
    roots = {name: os.path.abspath(path) for name, path in roots.items()}
    cwd = action.cwd or RootedPath("topobjdir", "")
    os.chdir(_resolve_path(cwd, roots, params))
    modules = [s for s in action.steps if s.module]
    in_process = len(modules) == 1 and not modules[0].fresh_process
    for step in action.steps:
        args = [v for arg in step.args for v in _resolve(arg, roots, params)]
        # A child process writes to stdout ahead of what this process buffers.
        sys.stdout.flush()
        if step.module and in_process:
            code = importlib.import_module(step.module).main(args)
        else:
            if step.module:
                command = [sys.executable, "-m", step.module]
            else:
                command = _resolve(step.executable, roots, params)
            code = subprocess.call(command + args)
        if code:
            return code
    return 0


def _name_value(text):
    name, separator, value = text.partition("=")
    if not separator:
        raise argparse.ArgumentTypeError(f"{text!r} is not NAME=VALUE")
    return name, value


def main(argv):
    parser = argparse.ArgumentParser(description="Run a build action from its spec.")
    parser.add_argument("spec", help="The JSON file that describes the action.")
    parser.add_argument(
        "--root",
        action="append",
        default=[],
        type=_name_value,
        metavar="NAME=PATH",
        help="The directory a root name of the spec stands for.",
    )
    parser.add_argument(
        "--param",
        action="append",
        default=[],
        type=_name_value,
        metavar="NAME=VALUE",
        help="The value of an invocation parameter of the spec.",
    )
    args = parser.parse_args(argv)

    with open(args.spec, encoding="utf-8") as fh:
        action = loads(fh.read())
    print(action.description, flush=True)
    try:
        return run(action, dict(args.root), dict(args.param))
    except ActionError as e:
        print(f"{action.id}: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
