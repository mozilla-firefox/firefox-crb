# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import io
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout

from mozunit import main

from mozbuild.action import run_action
from mozbuild.action_model import (
    Action,
    Arg,
    ArgGroup,
    InvocationParam,
    ListFile,
    RootedPath,
    Step,
    dumps,
)

WRITE_ARGV = (
    "import sys; "
    "open(sys.argv[1], 'a', encoding='utf-8').write(' '.join(sys.argv[2:]) + '\\n')"
)
TOUCH_HERE = "open('here.txt', 'w').close()"
MODULE_SOURCE = (
    "import os, sys\n"
    "def main(argv):\n"
    "    with open(argv[0], 'a', encoding='utf-8') as fh:\n"
    "        fh.write(f'module {os.getpid()} {\" \".join(argv[1:])}\\n')\n"
    "    print('module')\n"
    "    return int(os.environ.get('RUN_ACTION_EXIT', '0'))\n"
    "if __name__ == '__main__':\n"
    "    sys.exit(main(sys.argv[1:]))\n"
)


def python(code="pass", *args):
    executable = ArgGroup(
        "PYTHON", (Arg(text=sys.executable), Arg(text="-c"), Arg(text=code))
    )
    return Step(executable=executable, args=args)


class TestRunAction(unittest.TestCase):
    def setUp(self):
        self.cwd = os.getcwd()
        self.environ = dict(os.environ)
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.addCleanup(os.chdir, self.cwd)
        self.addCleanup(self.restore_environ)
        self.roots = {"topobjdir": self.tmp.name, "topsrcdir": self.tmp.name}
        with open(
            os.path.join(self.tmp.name, "action_mod.py"), "w", encoding="utf-8"
        ) as fh:
            fh.write(MODULE_SOURCE)
        sys.path.insert(0, self.tmp.name)
        self.addCleanup(sys.path.remove, self.tmp.name)
        self.addCleanup(sys.modules.pop, "action_mod", None)
        self.log = os.path.join(self.tmp.name, "log.txt")

    def restore_environ(self):
        os.environ.clear()
        os.environ.update(self.environ)

    def log_arg(self):
        return Arg(path=RootedPath("topobjdir", "log.txt"))

    def action(self, steps, **kwargs):
        return Action(
            relobjdir="",
            id="test",
            description="Test",
            steps=steps,
            inputs=(),
            **kwargs,
        )

    def write_spec(self, action):
        spec = os.path.join(self.tmp.name, "spec.json")
        with open(spec, "w", encoding="utf-8") as fh:
            fh.write(dumps(action))
        return spec

    def lines(self):
        with open(self.log, encoding="utf-8") as fh:
            return fh.read().splitlines()

    def test_executable_steps_run_in_order(self):
        steps = tuple(
            python(WRITE_ARGV, self.log_arg(), Arg(text=text))
            for text in ("one", "two")
        )
        self.assertEqual(run_action.run(self.action(steps), self.roots), 0)
        self.assertEqual(self.lines(), ["one", "two"])

    def test_failure_stops_later_steps(self):
        steps = (
            python("import sys; sys.exit(3)"),
            python(WRITE_ARGV, self.log_arg(), Arg(text="x")),
        )
        self.assertEqual(run_action.run(self.action(steps), self.roots), 3)
        self.assertFalse(os.path.exists(self.log))

    def test_single_module_step_runs_in_process(self):
        steps = (Step(module="action_mod", args=(self.log_arg(),)),)
        self.assertEqual(run_action.run(self.action(steps), self.roots), 0)
        self.assertEqual(self.lines(), [f"module {os.getpid()} "])

    def test_fresh_process_module_step(self):
        steps = (Step(module="action_mod", args=(self.log_arg(),), fresh_process=True),)
        os.environ["PYTHONPATH"] = self.tmp.name
        self.assertEqual(run_action.run(self.action(steps), self.roots), 0)
        self.assertNotEqual(self.lines(), [f"module {os.getpid()} "])

    def test_two_module_steps_run_in_fresh_processes(self):
        steps = (Step(module="action_mod", args=(self.log_arg(),)),) * 2
        os.environ["PYTHONPATH"] = self.tmp.name
        self.assertEqual(run_action.run(self.action(steps), self.roots), 0)
        self.assertEqual(len(self.lines()), 2)
        self.assertNotIn(f"module {os.getpid()} ", self.lines())

    def test_module_exit_code(self):
        os.environ["RUN_ACTION_EXIT"] = "5"
        steps = (Step(module="action_mod", args=(self.log_arg(),)),)
        self.assertEqual(run_action.run(self.action(steps), self.roots), 5)

    def test_module_output_comes_before_later_steps(self):
        steps = (
            Step(module="action_mod", args=(self.log_arg(),)),
            python("print('executable')"),
        )
        output = subprocess.check_output(
            [
                sys.executable,
                "-m",
                "mozbuild.action.run_action",
                self.write_spec(self.action(steps)),
                "--root",
                f"topobjdir={self.tmp.name}",
            ],
            env=dict(os.environ, PYTHONPATH=os.pathsep.join(sys.path)),
            text=True,
        )
        self.assertEqual(output.splitlines(), ["Test", "module", "executable"])

    def test_cwd(self):
        sub = os.path.join(self.tmp.name, "sub")
        os.mkdir(sub)
        action = self.action((python(TOUCH_HERE),), cwd=RootedPath("topobjdir", "sub"))
        self.assertEqual(run_action.run(action, self.roots), 0)
        self.assertTrue(os.path.exists(os.path.join(sub, "here.txt")))

    def test_cwd_defaults_to_topobjdir(self):
        elsewhere = tempfile.TemporaryDirectory()
        self.addCleanup(elsewhere.cleanup)
        os.chdir(elsewhere.name)
        action = self.action((python(TOUCH_HERE),))
        self.assertEqual(run_action.run(action, self.roots), 0)
        self.assertTrue(os.path.exists(os.path.join(self.tmp.name, "here.txt")))

    def test_relative_roots(self):
        sub = os.path.join(self.tmp.name, "sub")
        os.mkdir(sub)
        steps = (python(WRITE_ARGV, Arg(path=RootedPath("topobjdir", "out.txt"))),)
        os.chdir(self.tmp.name)
        roots = {"topobjdir": "sub", "topsrcdir": "sub"}
        action = self.action(steps, cwd=RootedPath("topobjdir", ""))
        self.assertEqual(run_action.run(action, roots), 0)
        self.assertTrue(os.path.exists(os.path.join(sub, "out.txt")))

    def test_params(self):
        steps = (
            python(
                WRITE_ARGV,
                self.log_arg(),
                InvocationParam("AB_CD"),
                InvocationParam("OTHER"),
                Arg(path=RootedPath("topobjdir", "{AB_CD}/f")),
            ),
        )
        action = self.action(
            steps,
            invocation_params=(InvocationParam("AB_CD"), InvocationParam("OTHER", "d")),
        )
        self.assertEqual(run_action.run(action, self.roots, {"AB_CD": "de"}), 0)
        self.assertEqual(self.lines(), [f"de d {os.path.join(self.tmp.name, 'de/f')}"])
        self.assertEqual(os.environ["AB_CD"], "de")

    def test_param_empty_string_is_set(self):
        for default, given in (("en-US", {"AB_CD": ""}), ("", {})):
            with self.subTest(default=default, given=given):
                action = self.action(
                    (python(),), invocation_params=(InvocationParam("AB_CD", default),)
                )
                os.environ["AB_CD"] = "host"
                self.assertEqual(run_action.run(action, self.roots, given), 0)
                self.assertEqual(os.environ["AB_CD"], "")

    def test_missing_param(self):
        action = self.action((python(),), invocation_params=(InvocationParam("AB_CD"),))
        with self.assertRaisesRegex(run_action.ActionError, "AB_CD"):
            run_action.run(action, self.roots)
        self.assertEqual(run_action.main([self.write_spec(action)]), 1)

    def test_unknown_root(self):
        steps = (python("pass", Arg(path=RootedPath("elsewhere", "f"))),)
        with self.assertRaisesRegex(run_action.ActionError, "elsewhere"):
            run_action.run(self.action(steps), self.roots)

    def test_arg_prefix_and_suffix_and_list_file(self):
        steps = (
            python(
                WRITE_ARGV,
                self.log_arg(),
                Arg(prefix="-o", path=RootedPath("topobjdir", "a"), suffix=".x"),
                ListFile(RootedPath("topobjdir", "l.list"), "list", ()),
            ),
        )
        self.assertEqual(run_action.run(self.action(steps), self.roots), 0)
        self.assertEqual(
            self.lines(),
            [
                f"-o{os.path.join(self.tmp.name, 'a')}.x "
                f"{os.path.join(self.tmp.name, 'l.list')}"
            ],
        )

    def test_main(self):
        steps = (python(WRITE_ARGV, self.log_arg(), InvocationParam("AB_CD")),)
        action = self.action(steps, invocation_params=(InvocationParam("AB_CD"),))
        spec = self.write_spec(action)
        argv = [spec, "--root", f"topobjdir={self.tmp.name}", "--param", "AB_CD=fr"]
        stdout = io.StringIO()
        with redirect_stdout(stdout):
            self.assertEqual(run_action.main(argv), 0)
        self.assertEqual(self.lines(), ["fr"])
        self.assertEqual(stdout.getvalue(), "Test\n")

    def test_main_root_without_path(self):
        spec = self.write_spec(self.action((python(),)))
        stderr = io.StringIO()
        with redirect_stderr(stderr), self.assertRaises(SystemExit):
            run_action.main([spec, "--root", "topobjdir"])
        self.assertIn("'topobjdir' is not NAME=VALUE", stderr.getvalue())


if __name__ == "__main__":
    main()
