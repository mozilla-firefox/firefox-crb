# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import contextlib
import functools
import os
import tempfile
import unittest
from unittest import mock

import mozpack.path as mozpath
import mozunit

from mozbuild.backend.common import (
    AUTOMATION_SETTINGS,
    automation_steps,
)
from mozbuild.configure.constants import Kernel
from mozbuild.controller import building
from mozbuild.controller.building import BuildDriver


class TestMakeBuild(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.calls = []

    def tearDown(self):
        self._tmp.cleanup()

    def _driver(
        self,
        make_extra,
        make_status,
        substs,
        make_lines=(),
        mozconfig_path=None,
        process_status=0,
    ):
        statuses = iter(make_status)

        def run_make(target, **kwargs):
            self.calls.append(("make", *target, kwargs["append_env"]))
            for line in make_lines:
                kwargs["line_handler"](line)
            return next(statuses)

        driver = mock.Mock(
            topsrcdir="/src",
            topobjdir=self._tmp.name,
            substs={"GMAKE": "make", **substs},
            mozconfig={
                "make_extra": make_extra,
                "make_flags": None,
                "path": mozconfig_path,
            },
        )
        driver.resolve_config_guess.return_value = "x86_64-pc-linux-gnu"
        driver.resolve_num_jobs.return_value = 4

        def run_process(args, **kwargs):
            self.calls.append((*args, kwargs["append_env"]))
            return process_status

        driver.run_process.side_effect = run_process
        driver._run_make.side_effect = run_make
        driver._run_backend_build = functools.partial(
            BuildDriver._run_backend_build, driver
        )
        return driver

    def _run(
        self,
        make_extra=(),
        make_status=(0, 0),
        environ=None,
        makeflags="-j4",
        mozconfig_path=None,
        process_status=0,
        substs=None,
        post_status=None,
        steps=(),
        make_lines=(),
        **kwargs,
    ):
        substs = {
            **(substs or {}),
            **{AUTOMATION_SETTINGS[step]: True for step in steps},
        }
        driver = self.driver = self._driver(
            list(make_extra),
            make_status,
            substs,
            make_lines,
            mozconfig_path=mozconfig_path,
            process_status=process_status,
        )
        if post_status is not None:

            def post_steps(env):
                self.calls.append(("post-steps", env))
                return post_status

            kwargs["post_steps"] = post_steps

        self.jobserver_makes = []

        @contextlib.contextmanager
        def jobserver(jobs, make=None):
            self.jobserver_makes.append(make)
            yield makeflags

        with mock.patch.dict(os.environ, environ or {}, clear=True), mock.patch.object(
            building, "jobserver", jobserver
        ), mock.patch.object(
            building, "make_version", return_value=(4, 4)
        ), mock.patch.object(
            building.subprocess, "Popen", **{"return_value.wait.return_value": 0}
        ):
            run_build = BuildDriver._run_make_build
            if "build" in kwargs:
                run_build = BuildDriver._run_backend_build
            status = run_build(
                driver,
                line_handler=self.calls.append,
                append_env={"FOO": "1"},
                **kwargs,
            )
        calls = [call if isinstance(call, str) else call[:-1] for call in self.calls]
        return status, calls, self.calls

    def test_make_build(self):
        status, calls, _ = self._run()
        self.assertEqual(status, 0)
        self.assertEqual(calls, [("make",)])
        self.assertEqual(self.jobserver_makes, ["make"])

    def test_make_build_post_steps(self):
        status, calls, full = self._run(
            environ={"MOZ_AUTOMATION": "1", "UPLOAD_PATH": self._tmp.name},
            substs={"SCCACHE_VERBOSE_STATS": True, "PYTHON3": "python3"},
            makeflags="-j4 --jobserver-auth=3,4",
            post_status=0,
        )
        self.assertEqual(status, 0)
        self.assertEqual(
            calls,
            [
                ("make", "--output-sync=line"),
                ("post-steps",),
                ("python3", "-m", "mozbuild.action.sccache_stats"),
            ],
        )
        self.assertEqual(full[1][-1]["MAKEFLAGS"], "-j4 --jobserver-auth=3,4")

    def test_make_build_post_steps_failure(self):
        status, calls, _ = self._run(
            environ={"MOZ_AUTOMATION": "1"}, make_status=(0,), post_status=3
        )
        self.assertEqual(status, 3)
        self.assertEqual(calls, [("make", "--output-sync=line"), ("post-steps",)])

    def test_make_build_found_mozconfig(self):
        mozconfig = os.path.join(self._tmp.name, "mozconfig")
        with open(mozconfig, "w", encoding="utf-8"):
            pass
        _, _, full = self._run(mozconfig_path=mozconfig)
        self.assertEqual(full[0][-1]["FOUND_MOZCONFIG"], mozpath.normsep(mozconfig))

    def test_make_build_automation(self):
        status, calls, full = self._run(
            make_extra=["MOZBUILD_MANAGE_SCCACHE_DAEMON=/sccache"],
            environ={"MOZ_AUTOMATION": "1", "UPLOAD_PATH": self._tmp.name},
            makeflags="-j4 --jobserver-auth=3,4",
        )
        self.assertEqual(status, 0)
        self.assertEqual(
            calls,
            [
                ("/sccache", "--stop-server"),
                ("/sccache", "--start-server"),
                ("make", "--output-sync=line"),
                ("/sccache", "--stop-server"),
            ],
        )
        start_env = full[1][-1]
        self.assertEqual(start_env["MAKEFLAGS"], "-j4 --jobserver-auth=3,4")
        self.assertEqual(start_env["SCCACHE_LOG"], "sccache=debug")
        self.assertEqual(full[2][-1]["MAKEFLAGS"], "-j4 --jobserver-auth=3,4")
        self.assertEqual(full[2][-1]["FOO"], "1")
        self.assertEqual(
            [
                call.kwargs["ignore_children"]
                for call in self.driver.run_process.call_args_list
            ],
            [True, True, True],
        )

    def test_make_build_automation_step_actions(self):
        status, calls, _ = self._run(
            environ={"MOZ_AUTOMATION": "1"},
            steps=("buildsymbols", "uploadsymbols"),
            substs={"COMPILE_ENVIRONMENT": True, "PYTHON3": "python3"},
        )
        self.assertEqual(status, 0)
        self.assertEqual(
            calls,
            [
                "BUILDSTATUS TIERS buildsymbols uploadsymbols",
                (
                    "make",
                    "--output-sync=line",
                    "default",
                    "automation",
                    "AUTOMATION_STEPS=buildsymbols uploadsymbols",
                ),
            ],
        )
        self.driver.run_process.assert_not_called()

    def test_make_build_automation_post_steps(self):
        status, calls, _ = self._run(
            environ={"MOZ_AUTOMATION": "1"},
            steps=("package",),
            substs={"COMPILE_ENVIRONMENT": True, "PYTHON3": "python3"},
            post_status=0,
        )
        self.assertEqual(status, 0)
        self.assertEqual(
            calls,
            [
                ("make", "--output-sync=line"),
                ("post-steps",),
                "BUILDSTATUS TIERS package",
                (
                    "make",
                    "--output-sync=line",
                    "automation",
                    "AUTOMATION_STEPS=package",
                ),
            ],
        )

    def test_make_build_dump_symbols(self):
        for environ, steps, expected in (
            ({"MOZ_AUTOMATION": "1"}, ("buildsymbols",), "1"),
            ({"MOZ_AUTOMATION": "1"}, (), None),
            ({}, ("buildsymbols",), None),
        ):
            self.calls = []
            _, _, full = self._run(
                environ=environ,
                steps=steps,
                substs={"COMPILE_ENVIRONMENT": True, "PYTHON3": "python3"},
            )
            make = next(call for call in full if not isinstance(call, str))
            self.assertEqual(make[-1].get("MOZ_DUMP_SYMBOLS"), expected)

    def test_make_build_automation_package_tests(self):
        status, calls, _ = self._run(
            environ={"MOZ_AUTOMATION": "1"},
            steps=("package-tests",),
            substs={
                **COMPILED,
                "PYTHON3": "python3",
                "MOZ_UI_LOCALE": "de",
            },
        )
        self.assertEqual(status, 0)
        self.assertEqual(
            calls,
            [
                "BUILDSTATUS TIERS package-tests",
                (
                    "make",
                    "--output-sync=line",
                    "default",
                    "automation",
                    "AUTOMATION_STEPS=package-tests",
                ),
            ],
        )

    def test_make_build_automation_package_actions(self):
        status, calls, _ = self._run(
            environ={"MOZ_AUTOMATION": "1"},
            steps=("package", "upload"),
            substs={
                "COMPILE_ENVIRONMENT": True,
                "PYTHON3": "python3",
                "MOZ_UI_LOCALE": "de",
            },
        )
        self.assertEqual(status, 0)
        self.assertEqual(
            calls,
            [
                "BUILDSTATUS TIERS package upload",
                (
                    "make",
                    "--output-sync=line",
                    "default",
                    "automation",
                    "AUTOMATION_STEPS=package upload upload-package",
                ),
            ],
        )

    def test_make_build_automation_check(self):
        status, calls, _ = self._run(
            environ={"MOZ_AUTOMATION": "1"},
            steps=("check",),
            substs={"COMPILE_ENVIRONMENT": True, "PYTHON3": "python3"},
        )
        self.assertEqual(status, 0)
        self.assertEqual(
            calls,
            [
                "BUILDSTATUS TIERS check",
                (
                    "make",
                    "--output-sync=line",
                    "default",
                    "automation",
                    "AUTOMATION_STEPS=check",
                ),
            ],
        )

    def test_make_build_automation_post_steps_failure(self):
        status, calls, _ = self._run(
            environ={"MOZ_AUTOMATION": "1"},
            steps=("check",),
            substs={"COMPILE_ENVIRONMENT": True, "PYTHON3": "python3"},
            post_status=2,
        )
        self.assertEqual(status, 2)
        self.assertEqual(calls, [("make", "--output-sync=line"), ("post-steps",)])

    def test_make_build_automation_failure(self):
        status, calls, _ = self._run(
            environ={"MOZ_AUTOMATION": "1"},
            steps=("package",),
            substs={"COMPILE_ENVIRONMENT": True, "PYTHON3": "python3"},
            make_status=(2,),
        )
        self.assertEqual(status, 2)
        self.assertEqual(
            calls,
            [
                "BUILDSTATUS TIERS package",
                (
                    "make",
                    "--output-sync=line",
                    "default",
                    "automation",
                    "AUTOMATION_STEPS=package",
                ),
            ],
        )

    def test_make_build_automation_post_steps_make_failure(self):
        status, calls, _ = self._run(
            environ={"MOZ_AUTOMATION": "1"},
            steps=("package",),
            substs={"COMPILE_ENVIRONMENT": True, "PYTHON3": "python3"},
            make_status=(0, 2),
            post_status=0,
        )
        self.assertEqual(status, 2)
        self.assertEqual(
            calls,
            [
                ("make", "--output-sync=line"),
                ("post-steps",),
                "BUILDSTATUS TIERS package",
                (
                    "make",
                    "--output-sync=line",
                    "automation",
                    "AUTOMATION_STEPS=package",
                ),
            ],
        )

    def _backend(self, status):
        def build(env):
            self.calls.append(("backend", env))
            return status

        return build

    def test_backend_build_automation(self):
        status, calls, full = self._run(
            make_extra=["MOZBUILD_MANAGE_SCCACHE_DAEMON=/sccache"],
            environ={"MOZ_AUTOMATION": "1", "UPLOAD_PATH": self._tmp.name},
            steps=("check", "package"),
            substs={
                "COMPILE_ENVIRONMENT": True,
                "MOZ_UI_LOCALE": "de",
                "PYTHON3": "python3",
            },
            post_status=0,
            build=self._backend(0),
        )
        self.assertEqual(status, 0)
        self.assertEqual(
            calls,
            [
                ("/sccache", "--stop-server"),
                ("/sccache", "--start-server"),
                ("backend",),
                ("post-steps",),
                ("/sccache", "--stop-server"),
            ],
        )
        self.assertNotIn("MAKEFLAGS", full[2][-1])
        self.assertEqual(self.jobserver_makes, [])

    def test_backend_build_skips_post_steps(self):
        # None is a backend without a build method, 2 is a failed build.
        for backend_status in (None, 2):
            with self.subTest(backend_status=backend_status):
                self.calls = []
                status, calls, _ = self._run(
                    make_extra=["MOZBUILD_MANAGE_SCCACHE_DAEMON=/sccache"],
                    environ={"MOZ_AUTOMATION": "1", "UPLOAD_PATH": self._tmp.name},
                    post_status=0,
                    build=self._backend(backend_status),
                )
                self.assertEqual(status, backend_status)
                self.assertEqual(
                    calls,
                    [
                        ("/sccache", "--stop-server"),
                        ("/sccache", "--start-server"),
                        ("backend",),
                        ("/sccache", "--stop-server"),
                    ],
                )

    def test_make_build_failure_stops_sccache(self):
        status, calls, _ = self._run(
            make_extra=["MOZBUILD_MANAGE_SCCACHE_DAEMON=/sccache"],
            make_status=(2,),
            environ={"MOZ_AUTOMATION": "1", "UPLOAD_PATH": self._tmp.name},
        )
        self.assertEqual(status, 2)
        self.assertEqual(
            calls,
            [
                ("/sccache", "--stop-server"),
                ("/sccache", "--start-server"),
                ("make", "--output-sync=line"),
                ("/sccache", "--stop-server"),
            ],
        )

    def test_make_build_sccache_stats(self):
        status, calls, _ = self._run(
            make_extra=["MOZBUILD_MANAGE_SCCACHE_DAEMON=/sccache"],
            environ={"MOZ_AUTOMATION": "1", "UPLOAD_PATH": self._tmp.name},
            substs={"SCCACHE_VERBOSE_STATS": True, "PYTHON3": "python3"},
        )
        self.assertEqual(status, 0)
        self.assertEqual(
            calls,
            [
                ("/sccache", "--stop-server"),
                ("/sccache", "--start-server"),
                ("make", "--output-sync=line"),
                ("python3", "-m", "mozbuild.action.sccache_stats"),
                ("/sccache", "--stop-server"),
            ],
        )

    def test_make_build_sccache_stats_automation(self):
        for post_status, expected in (
            (
                None,
                [
                    "BUILDSTATUS TIERS check",
                    (
                        "make",
                        "--output-sync=line",
                        "default",
                        "automation",
                        "AUTOMATION_STEPS=check sccache-stats",
                    ),
                ],
            ),
            (
                0,
                [
                    ("make", "--output-sync=line"),
                    ("post-steps",),
                    "BUILDSTATUS TIERS check",
                    (
                        "make",
                        "--output-sync=line",
                        "automation",
                        "AUTOMATION_STEPS=check sccache-stats",
                    ),
                ],
            ),
        ):
            self.calls = []
            status, calls, _ = self._run(
                environ={"MOZ_AUTOMATION": "1"},
                steps=("check",),
                substs={
                    "COMPILE_ENVIRONMENT": True,
                    "PYTHON3": "python3",
                    "SCCACHE_VERBOSE_STATS": True,
                },
                post_status=post_status,
            )
            self.assertEqual(status, 0)
            self.assertEqual(calls, expected)
            self.driver.run_process.assert_not_called()

    def test_make_build_build_steps(self):
        status, calls, _ = self._run(
            build_steps=["android-stage-package", "android-archive-geckoview"]
        )
        self.assertEqual(status, 0)
        self.assertEqual(
            calls,
            [
                "BUILDSTATUS TIERS android-stage-package android-archive-geckoview",
                (
                    "make",
                    "default",
                    "automation",
                    "AUTOMATION_STEPS=android-stage-package android-archive-geckoview",
                ),
            ],
        )
        self.driver.run_process.assert_not_called()

    def test_make_build_build_steps_automation(self):
        status, calls, _ = self._run(
            environ={"MOZ_AUTOMATION": "1"},
            steps=("package",),
            substs={
                "COMPILE_ENVIRONMENT": True,
                "MOZ_BUILD_APP": "mobile/android",
                "PYTHON3": "python3",
            },
            build_steps=["android-stage-package", "android-archive-geckoview"],
        )
        self.assertEqual(status, 0)
        self.assertEqual(
            calls,
            [
                "BUILDSTATUS TIERS android-stage-package android-archive-geckoview "
                "package",
                (
                    "make",
                    "--output-sync=line",
                    "default",
                    "automation",
                    "AUTOMATION_STEPS=android-stage-package "
                    "android-archive-geckoview package",
                ),
            ],
        )

    def test_backend_build_sccache_stats_automation(self):
        status, calls, _ = self._run(
            environ={"MOZ_AUTOMATION": "1"},
            steps=("check",),
            substs={
                "COMPILE_ENVIRONMENT": True,
                "PYTHON3": "python3",
                "SCCACHE_VERBOSE_STATS": True,
            },
            build=self._backend(0),
        )
        self.assertEqual(status, 0)
        self.assertEqual(
            calls,
            [
                ("backend",),
                ("python3", "-m", "mozbuild.action.sccache_stats"),
            ],
        )

    def test_make_build_sccache_stats_failure(self):
        status, calls, _ = self._run(
            make_status=(2,),
            substs={"SCCACHE_VERBOSE_STATS": True, "PYTHON3": "python3"},
        )
        self.assertEqual(status, 2)
        self.assertEqual(calls, [("make",)])

    def test_make_build_sccache_without_upload_path(self):
        status, calls, _ = self._run(
            make_extra=["MOZBUILD_MANAGE_SCCACHE_DAEMON=/sccache"]
        )
        self.assertEqual(status, 1)
        self.assertEqual(calls, [])

    def test_make_build_sccache_start_failure(self):
        status, calls, _ = self._run(
            make_extra=["MOZBUILD_MANAGE_SCCACHE_DAEMON=/sccache"],
            environ={"MOZ_AUTOMATION": "1", "UPLOAD_PATH": self._tmp.name},
            process_status=1,
        )
        self.assertEqual(status, 1)
        self.assertEqual(
            calls, [("/sccache", "--stop-server"), ("/sccache", "--start-server")]
        )


class TestManagedSccache(unittest.TestCase):
    def test_managed_sccache_last_assignment(self):
        self.assertEqual(
            building.managed_sccache([
                "MOZBUILD_MANAGE_SCCACHE_DAEMON=/shared/sccache",
                "MOZBUILD_MANAGE_SCCACHE_DAEMON=/local/sccache",
            ]),
            "/local/sccache",
        )

    def test_managed_sccache_environment(self):
        with mock.patch.dict(
            os.environ, {"MOZBUILD_MANAGE_SCCACHE_DAEMON": "/env/sccache"}
        ):
            self.assertEqual(building.managed_sccache([]), "/env/sccache")
            self.assertEqual(
                building.managed_sccache(["MOZBUILD_MANAGE_SCCACHE_DAEMON=/sccache"]),
                "/sccache",
            )


ALL_STEPS = dict.fromkeys(AUTOMATION_SETTINGS.values(), True)

COMPILED = {
    "COMPILE_ENVIRONMENT": True,
    "ENABLE_TESTS": True,
    "MOZ_WIDGET_TOOLKIT": "gtk",
}


STEPS = [
    "package-tests",
    "buildsymbols",
    "uploadsymbols",
    "package",
    "package-generated-sources",
    "upload",
    "check",
]


class TestSelectAutomationSteps(unittest.TestCase):
    def test_select_automation_steps(self):
        self.assertEqual(automation_steps({**COMPILED, **ALL_STEPS}), STEPS)

    def test_select_automation_steps_disabled_variable(self):
        self.assertEqual(
            automation_steps({**COMPILED, "MOZ_AUTOMATION_UPLOAD": True}),
            ["upload"],
        )

    def test_select_automation_steps_without_tests(self):
        self.assertEqual(
            automation_steps({
                "COMPILE_ENVIRONMENT": True,
                "MOZ_WIDGET_TOOLKIT": "gtk",
                **ALL_STEPS,
            }),
            STEPS[1:],
        )

    def test_select_automation_steps_without_widget_toolkit(self):
        self.assertEqual(
            automation_steps({
                "COMPILE_ENVIRONMENT": True,
                "ENABLE_TESTS": True,
                **ALL_STEPS,
            }),
            STEPS[1:],
        )

    def test_select_automation_steps_no_compile_environment(self):
        self.assertEqual(
            automation_steps({
                "ENABLE_TESTS": True,
                "MOZ_WIDGET_TOOLKIT": "gtk",
                **ALL_STEPS,
            }),
            ["package-tests", "upload"],
        )

    def test_select_automation_steps_artifact_build(self):
        self.assertEqual(
            automation_steps({
                "MOZ_ARTIFACT_BUILDS": True,
                "ENABLE_TESTS": True,
                "MOZ_WIDGET_TOOLKIT": "gtk",
                **ALL_STEPS,
                "USE_ARTIFACT": True,
            }),
            STEPS[:-1],
        )

    def test_select_automation_steps_profile_generate(self):
        self.assertEqual(
            automation_steps({**COMPILED, "MOZ_PROFILE_GENERATE": True, **ALL_STEPS}),
            STEPS[:-1],
        )

    def test_select_automation_steps_cross_compile(self):
        cross = {**COMPILED, "CROSS_COMPILE": True, "HOST_OS_ARCH": Kernel("Linux")}
        self.assertEqual(
            automation_steps({
                **cross,
                "OS_TARGET": "Android",
                "TARGET_CPU": "x86_64",
                **ALL_STEPS,
            }),
            STEPS[:-1],
        )
        self.assertEqual(
            automation_steps({
                **cross,
                "OS_TARGET": "Linux",
                "TARGET_CPU": "aarch64",
                **ALL_STEPS,
            }),
            STEPS[:-1],
        )
        self.assertEqual(
            automation_steps({
                **cross,
                "OS_TARGET": "Linux",
                "TARGET_CPU": "x86",
                **ALL_STEPS,
            }),
            STEPS,
        )


if __name__ == "__main__":
    mozunit.main()
