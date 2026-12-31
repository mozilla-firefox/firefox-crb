# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import io
import os
import tempfile
import unittest
from unittest import mock

import mozpack.path as mozpath
import mozunit
from mozfile import json

from mozbuild.action import check_tests


class TestCheckTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = mozpath.normsep(self._tmp.name)
        self.program = self._write("prog")

    def tearDown(self):
        self._tmp.cleanup()

    def _write(self, name):
        path = mozpath.join(self.tmp, name)
        os.makedirs(mozpath.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(name)
        return path

    def _test(self, *args, depends=(), env=None, description=None, cwd=None):
        return {
            "argv": [self.program, *args],
            "cwd": cwd or self.tmp,
            "depends": list(depends),
            "description": description,
            "env": env or {},
        }

    def _run(self, tests, statuses=None, environ=None, test=0):
        path = mozpath.join(self.tmp, "check-tests.json")
        with open(path, "w", encoding="utf-8") as fh:
            json.dump({"rust": [], "tests": tests}, fh)
        with mock.patch.dict(os.environ, environ or {}, clear=True), mock.patch.object(
            check_tests.subprocess, "call", side_effect=statuses or (lambda *a, **k: 0)
        ) as call, mock.patch.object(
            check_tests.buildconfig, "topobjdir", self.tmp
        ), mock.patch("sys.stdout", new_callable=io.StringIO) as stdout:
            status = check_tests.main([str(test)])
        return status, call, stdout.getvalue()

    def test_check_tests_one_test(self):
        tests = [self._test("first"), self._test("second")]
        for index, name in enumerate(("first", "second")):
            with mock.patch("sys.stderr", new_callable=io.StringIO) as stderr:
                status, call, _ = self._run(tests, statuses=[3], test=index)
            self.assertEqual(status, 3)
            self.assertEqual(
                [c.args[0] for c in call.call_args_list], [[self.program, name]]
            )
            self.assertEqual(
                stderr.getvalue(), f"{self.program} {name} failed with status 3\n"
            )

    def test_check_tests(self):
        status, call, stdout = self._run(
            [self._test("--flag", env={"FOO": "1"}, description="the program")],
            environ={"BAR": "2"},
        )
        self.assertEqual(status, 0)
        self.assertEqual(
            call.call_args_list,
            [
                mock.call(
                    [self.program, "--flag"],
                    cwd=self.tmp,
                    env={"BAR": "2", "FOO": "1"},
                )
            ],
        )
        self.assertEqual(stdout, "Running the program\n")

    def test_check_tests_wildcard_argument(self):
        self._write("ok/a.ipdl")
        _, call, _ = self._run([self._test(f"{self.tmp}/ok/*.ipdl")])
        self.assertEqual(
            call.call_args.args[0], [self.program, f"{self.tmp}/ok/*.ipdl"]
        )

    def test_check_tests_launch_failure(self):
        with mock.patch("sys.stderr", new_callable=io.StringIO) as stderr:
            status, _, _ = self._run(
                [self._test("one")], statuses=[PermissionError("denied")]
            )
        self.assertEqual(status, 1)
        self.assertEqual(stderr.getvalue(), f"Running {self.program} failed: denied\n")

    def test_check_tests_missing_depends(self):
        missing = mozpath.join(self.tmp, "missing.py")
        with mock.patch("sys.stderr", new_callable=io.StringIO) as stderr:
            status, call, _ = self._run([self._test(depends=[missing])])
        self.assertEqual(status, 1)
        self.assertEqual(call.call_args_list, [])
        self.assertEqual(stderr.getvalue(), f"Missing check test inputs: {missing}\n")

    def test_check_tests_shell_script_on_windows(self):
        self.program = self._write("test.sh")
        with mock.patch.object(check_tests.os, "name", "nt"):
            _, call, _ = self._run([self._test("arg")])
        self.assertEqual(call.call_args.args[0], ["sh", self.program, "arg"])

    def test_main_needs_a_test(self):
        with mock.patch("sys.stderr", new_callable=io.StringIO):
            with self.assertRaises(SystemExit):
                check_tests.main([])


if __name__ == "__main__":
    mozunit.main()
