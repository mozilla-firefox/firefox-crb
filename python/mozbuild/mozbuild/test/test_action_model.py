# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import unittest

from mozunit import main

from mozbuild.action_model import (
    Action,
    Arg,
    ArgGroup,
    InvocationParam,
    ListFile,
    Output,
    RootedPath,
    Step,
    dumps,
    loads,
)


def rooted(path, root="topobjdir"):
    return RootedPath(root, path)


def sample_action(**kwargs):
    out = rooted("{AB_CD}/out.txt")
    param = InvocationParam("AB_CD", "en-US")
    objects = ListFile(
        rooted("objs.list"),
        "list",
        (Arg(path=rooted("a.o"), direction="input"),),
        relative_to=rooted(""),
    )
    values = {
        "relobjdir": "dom/base",
        "id": "gen-out",
        "description": "Generate out.txt",
        "steps": (
            Step(
                module="mozbuild.action.file_generate",
                args=(
                    Arg(path=out, direction="output"),
                    Arg(text="--flag"),
                    param,
                    ArgGroup("DEFINES", (Arg(text="-DFOO=1"),)),
                    objects,
                    ArgGroup("OBJS", (param, objects, ArgGroup("LIBS", ()))),
                ),
            ),
            Step(
                executable=ArgGroup("STRIP", (Arg(text="strip"),)),
                args=(Arg(prefix="-o", path=out, suffix=".x"),),
                fresh_process=True,
            ),
        ),
        "inputs": (rooted("gen.py", "topsrcdir"),),
        "input_sets": ("build-virtualenv",),
        "config_keys": ("MOZ_APP_NAME",),
        "outputs": (Output(out), Output(rooted("out.pdb"), "pdb", optional=True)),
        "invocation_params": (param,),
        "env_names": ("MOZ_UPDATE_CHANNEL",),
        "depfile": rooted(".deps/out.txt.pp"),
        "incremental_state": (rooted("out.track"),),
        "input_discovery": "runner",
        "force": True,
        "category": "generate",
        "cwd": rooted("dom/base"),
    }
    values.update(kwargs)
    return Action(**values)


class TestActionModel(unittest.TestCase):
    def test_action_roundtrip(self):
        action = sample_action()
        self.assertEqual(loads(dumps(action)), action)

    def test_action_roundtrip_defaults(self):
        action = Action(
            relobjdir="",
            id="min",
            description="Minimal",
            steps=(Step(module="mozbuild.action.zip"),),
            inputs=(),
        )
        self.assertEqual(loads(dumps(action)), action)

    def test_spec_path(self):
        self.assertEqual(sample_action().spec_path(), "dom/base/.actions/gen-out.json")
        self.assertEqual(
            sample_action(relobjdir="").spec_path(), ".actions/gen-out.json"
        )

    def test_invalid_values(self):
        tool = ArgGroup("CC", (Arg(text="cc"),))
        written = ArgGroup("OUT", (Arg(path=rooted("a"), direction="output"),))
        in_executable = (Step(executable=written),)
        in_group = (Step(module="m", args=(written,)),)
        path = rooted("a")
        cases = (
            ("either text or a path", Arg, {"text": "x", "path": path}),
            ("need a path", Arg, {"text": "x", "prefix": "-o"}),
            ("need a path", Arg, {"text": "x", "suffix": ".x"}),
            ("need a path", Arg, {"text": "x", "direction": "input"}),
            ("unknown direction", Arg, {"path": path, "direction": "both"}),
            ("either an executable or a module", Step, {}),
            (
                "either an executable or a module",
                Step,
                {"executable": tool, "module": "m"},
            ),
            ("unsupported Step argument", Step, {"module": "m", "args": ("text",)}),
            (
                "unknown list file style",
                ListFile,
                {"path": path, "style": "other", "contents": ()},
            ),
            ("unknown output role", Output, {"path": path, "role": "other"}),
            ("unknown input_discovery", sample_action, {"input_discovery": "magic"}),
            ("not a declared output", sample_action, {"outputs": ()}),
            (
                "not a declared output",
                sample_action,
                {"outputs": (), "steps": in_executable},
            ),
            (
                "not a declared output",
                sample_action,
                {"outputs": (), "steps": in_group},
            ),
        )
        for message, build, kwargs in cases:
            with self.subTest(build=build.__name__, **kwargs):
                with self.assertRaisesRegex(ValueError, message):
                    build(**kwargs)


if __name__ == "__main__":
    main()
