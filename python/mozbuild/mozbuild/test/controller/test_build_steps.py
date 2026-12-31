# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import functools
import unittest
from unittest import mock

import mozunit

from mozbuild.controller import building
from mozbuild.controller.building import (
    BuildDriver,
    build_step_command,
    group_make_targets,
    select_build_steps,
)

ANDROID = {"MOZ_BUILD_APP": "mobile/android"}
ARTIFACT = {"MOZ_ARTIFACT_BUILDS": True}
TESTS = {"ENABLE_TESTS": True, "MOZ_WIDGET_TOOLKIT": "gtk"}
# A configuration that packages an application.
PACKAGED = {
    "MOZ_BUILD_APP": "browser",
    "MOZ_PKG_BASENAME": "firefox-156.0a1.en-US.linux-x86_64",
    "MOZ_PKG_APPNAME": "firefox",
    "MOZ_PKG_VERSION": "156.0a1",
    "MOZ_PKG_PLATFORM": "linux-x86_64",
    "PKG_SUFFIX": ".tar.xz",
    "MOZ_PKG_DIR_DEFAULT": "firefox",
    "JSSHELL_NAME": "jsshell-linux-x86_64.zip",
    "MOZ_UI_LOCALE": "en-US",
}


class TestSelectBuildSteps(unittest.TestCase):
    def test_select_build_steps_default(self):
        self.assertEqual(select_build_steps(None, ARTIFACT), (["artifact"], None))

    def test_select_build_steps_default_empty(self):
        self.assertEqual(select_build_steps([], ARTIFACT), (["artifact"], None))

    def test_select_build_steps_default_disabled(self):
        self.assertEqual(select_build_steps(None, {}), ([], None))

    def test_select_build_steps_requested(self):
        self.assertEqual(
            select_build_steps(["artifact", "faster"], ARTIFACT),
            (["artifact"], ["faster"]),
        )

    def test_select_build_steps_requested_only(self):
        self.assertEqual(select_build_steps(["artifact"], ARTIFACT), (["artifact"], []))

    def test_select_build_steps_not_requested(self):
        self.assertEqual(select_build_steps(["faster"], ARTIFACT), ([], ["faster"]))

    def test_select_build_steps_automation_step(self):
        self.assertEqual(
            select_build_steps(["upload", "faster"], {"MOZ_UI_LOCALE": "en-US"}),
            (["upload"], ["faster"]),
        )

    def test_select_build_steps_all_automation_step(self):
        self.assertEqual(
            select_build_steps(
                ["upload", "default"], {**ARTIFACT, "MOZ_UI_LOCALE": "en-US"}
            ),
            (["artifact", "upload"], ["default"]),
        )

    def test_select_build_steps_package_tests_disabled(self):
        with self.assertRaisesRegex(
            ValueError, "Not enabled in this build: package-tests"
        ):
            select_build_steps(
                ["package-tests"], {"ENABLE_TESTS": True, "MOZ_UI_LOCALE": "en-US"}
            )

    def test_select_build_steps_packaging_target(self):
        self.assertEqual(
            select_build_steps(["install"], PACKAGED),
            (["install"], ["stage-package"]),
        )
        self.assertEqual(
            select_build_steps(["install", "package-dupes", "upload"], PACKAGED),
            (["install", "upload"], ["stage-package", "package-dupes"]),
        )

    def test_select_build_steps_backend_target(self):
        for target in ("package", "package-tests", "stage-package"):
            self.assertEqual(
                select_build_steps([target], {**TESTS, "MOZ_UI_LOCALE": "en-US"}),
                ([], [target]),
            )

    def test_select_build_steps_install_not_a_step(self):
        self.assertEqual(
            select_build_steps(["install"], {"MOZ_UI_LOCALE": "en-US"}),
            ([], ["install"]),
        )

    def test_select_build_steps_install_js_standalone(self):
        with self.assertRaisesRegex(ValueError, "mach build mozjs-install"):
            select_build_steps(["install"], {"JS_STANDALONE": True})

    def test_select_build_steps_mozjs_install(self):
        self.assertEqual(
            select_build_steps(["mozjs-install"], {"JS_STANDALONE": True}),
            (["mozjs-install"], ["default"]),
        )

    def test_select_build_steps_mozjs_install_target(self):
        self.assertEqual(
            select_build_steps(["mozjs-install", "export"], {"JS_STANDALONE": True}),
            (["mozjs-install"], ["export"]),
        )

    def test_select_build_steps_mozjs_install_disabled(self):
        with self.assertRaisesRegex(
            ValueError, "Not enabled in this build: mozjs-install"
        ):
            select_build_steps(["mozjs-install"], {})

    def test_select_build_steps_requested_disabled(self):
        with self.assertRaisesRegex(ValueError, "Not enabled in this build: artifact"):
            select_build_steps(["artifact"], {})

    def test_select_build_steps_all(self):
        for target in ("all", "default"):
            self.assertEqual(
                select_build_steps([target], ARTIFACT), (["artifact"], [target])
            )

    def test_select_build_steps_all_disabled(self):
        self.assertEqual(select_build_steps(["default"], {}), ([], ["default"]))

    def test_select_build_steps_directory(self):
        self.assertEqual(
            select_build_steps(["all"], ARTIFACT, "some/dir"), ([], ["all"])
        )

    def test_select_build_steps_fat_aar(self):
        self.assertEqual(
            select_build_steps(
                None, {**ARTIFACT, "MOZ_ANDROID_FAT_AAR_ARCHITECTURES": ["x86_64"]}
            ),
            (["artifact", "android-fat-aar-artifact"], None),
        )

    def test_select_build_steps_fat_aar_disabled(self):
        with self.assertRaisesRegex(
            ValueError, "Not enabled in this build: android-fat-aar-artifact"
        ):
            select_build_steps(["android-fat-aar-artifact"], ARTIFACT)

    def test_select_build_steps_android(self):
        self.assertEqual(
            select_build_steps(None, ANDROID),
            (["android-stage-package", "android-archive-geckoview"], None),
        )

    def test_select_build_steps_android_disabled(self):
        with self.assertRaisesRegex(
            ValueError, "Not enabled in this build: android-archive-geckoview"
        ):
            select_build_steps(
                ["android-archive-geckoview"], {"MOZ_BUILD_APP": "browser"}
            )


class TestGroupMakeTargets(unittest.TestCase):
    PAIRS = [
        (None, "chrome-de"),
        (None, "chrome-fr"),
        ("/obj/dir", "export"),
        ("/obj/dir", None),
    ]

    def test_group_make_targets(self):
        self.assertEqual(group_make_targets(self.PAIRS, False), self.PAIRS)

    def test_group_make_targets_unordered(self):
        self.assertEqual(
            group_make_targets(self.PAIRS, True),
            [
                (None, ["chrome-de", "chrome-fr"]),
                ("/obj/dir", ["export"]),
                ("/obj/dir", []),
            ],
        )


class TestBuildStepCommand(unittest.TestCase):
    def _command(self, substs, step="artifact"):
        return build_step_command(step, {"PYTHON3": "python3", **substs})

    def test_build_step_command_upload(self):
        self.assertEqual(
            self._command({"MOZ_UI_LOCALE": "de"}, step="upload"),
            [
                "python3",
                "-m",
                "mozbuild.action.package_upload",
                "--ab-cd=de",
                "--upload-path=dist/upload",
            ],
        )

    def test_build_step_command_check(self):
        with self.assertRaisesRegex(ValueError, "The backend builds check"):
            self._command({}, step="check")

    def test_build_step_command_install(self):
        self.assertEqual(
            self._command(PACKAGED, step="install"),
            ["python3", "-m", "mozbuild.action.package_install"],
        )

    def test_build_step_command_mozjs_install(self):
        self.assertEqual(
            self._command({}, step="mozjs-install"),
            ["python3", "-m", "mozbuild.action.mozjs_install"],
        )

    def test_build_step_command_package_compare(self):
        self.assertEqual(
            self._command({}, step="package-compare"),
            ["python3", "-m", "mozbuild.action.package_compare"],
        )

    def test_build_step_command_fat_aar(self):
        self.assertEqual(
            self._command(
                {"MOZ_ANDROID_FAT_AAR_ARCHITECTURES": ["armeabi-v7a", "x86_64"]},
                step="android-fat-aar-artifact",
            ),
            [
                "python3",
                "-m",
                "mozbuild.action.fat_aar",
                "--android-architectures",
                "armeabi-v7a",
                "x86_64",
            ],
        )

    def test_build_step_command_fat_aar_desktop(self):
        self.assertEqual(
            self._command(
                {
                    "MOZ_ANDROID_FAT_AAR_ARCHITECTURES": ["arm64-v8a"],
                    "MOZ_ANDROID_FAT_AAR_DESKTOP_ARCHITECTURES": ["linux-x86-64"],
                },
                step="android-fat-aar-artifact",
            ),
            [
                "python3",
                "-m",
                "mozbuild.action.fat_aar",
                "--android-architectures",
                "arm64-v8a",
                "--desktop-architectures",
                "linux-x86-64",
            ],
        )

    def test_build_step_command_android_stage_package(self):
        self.assertEqual(
            self._command(
                {**ANDROID, "top_srcdir": "/src"}, step="android-stage-package"
            ),
            ["python3", "/src/mach", "build", "stage-package"],
        )

    def test_build_step_command_android_archive_geckoview(self):
        self.assertEqual(
            self._command(ANDROID, step="android-archive-geckoview"),
            ["python3", "-m", "mozbuild.action.android_archive_geckoview"],
        )

    def test_build_step_command_android_archive_geckoview_automation(self):
        self.assertEqual(
            self._command(
                {**ANDROID, "MOZ_AUTOMATION": "1"}, step="android-archive-geckoview"
            ),
            [
                "python3",
                "-m",
                "mozbuild.action.android_archive_geckoview",
                "--no-configuration-cache",
            ],
        )

    def test_build_step_command_artifact(self):
        self.assertEqual(
            self._command({**ARTIFACT, "ENABLE_TESTS": True}),
            ["python3", "-m", "mozbuild.action.artifact_install"],
        )

    def test_build_step_command_artifact_no_tests(self):
        self.assertEqual(
            self._command(ARTIFACT),
            ["python3", "-m", "mozbuild.action.artifact_install", "--no-tests"],
        )

    def test_build_step_command_artifact_symbols(self):
        self.assertEqual(
            self._command({
                **ARTIFACT,
                "ENABLE_TESTS": True,
                "MOZ_ARTIFACT_BUILD_SYMBOLS": True,
            }),
            ["python3", "-m", "mozbuild.action.artifact_install", "--symbols"],
        )

    def test_build_step_command_artifact_symbols_full(self):
        self.assertEqual(
            self._command({
                **ARTIFACT,
                "ENABLE_TESTS": True,
                "MOZ_ARTIFACT_BUILD_SYMBOLS": "full",
            }),
            ["python3", "-m", "mozbuild.action.artifact_install", "--symbols=full"],
        )

    def test_build_step_command_unknown(self):
        with self.assertRaisesRegex(ValueError, "Unknown build step: faster"):
            self._command({}, step="faster")


class TestRunBuildSteps(unittest.TestCase):
    def test_run_build_steps_env(self):
        driver = mock.Mock(topsrcdir="/src", topobjdir="/obj")
        driver.run_process.return_value = 0
        output = mock.Mock()

        status = BuildDriver._run_build_steps(
            driver,
            ["android-archive-geckoview"],
            {**ANDROID, "PYTHON3": "python3"},
            output,
            {"FOO": "1"},
        )

        self.assertEqual(status, 0)
        self.assertEqual(
            driver.run_process.call_args,
            mock.call(
                ["python3", "-m", "mozbuild.action.android_archive_geckoview"],
                cwd="/obj",
                append_env={"FOO": "1"},
                line_handler=output.on_stdout_line,
                stderr_line_handler=output.on_stderr_line,
                ensure_exit_code=False,
                ignore_children=True,
            ),
        )

    def _run(self, status):
        driver = mock.Mock(topsrcdir="/src", topobjdir="/obj")
        driver.run_process.return_value = status
        output = mock.Mock()
        result = BuildDriver._run_build_steps(
            driver, ["artifact"], {**ARTIFACT, "PYTHON3": "python3"}, output, {}
        )
        return result, [c.args[0] for c in output.on_stdout_line.call_args_list]

    def test_run_build_steps(self):
        self.assertEqual(
            self._run(0),
            (
                0,
                [
                    "BUILDSTATUS TIERS artifact",
                    "BUILDSTATUS TIER_START artifact",
                    "BUILDSTATUS TIER_FINISH artifact",
                ],
            ),
        )

    def test_run_build_steps_failure(self):
        self.assertEqual(
            self._run(2),
            (2, ["BUILDSTATUS TIERS artifact", "BUILDSTATUS TIER_START artifact"]),
        )


class TestBuild(unittest.TestCase):
    def _build(self, what, substs, **kwargs):
        """Run `_build` and return what it ran, in order. A step is named by its
        action module, since `build_step_command` owns the arguments."""
        calls = []
        self.driver = driver = mock.MagicMock(topsrcdir="/src", topobjdir="/obj")
        driver._check_clobber.return_value = False
        driver.build_out_of_date.return_value = False
        driver.config_environment.substs = {
            "PYTHON3": "python3",
            "BUILD_BACKENDS": ["RecursiveMake"],
            **substs,
        }
        driver._run_build_steps = functools.partial(
            BuildDriver._run_build_steps, driver
        )
        driver._run_build_steps_with_jobserver.side_effect = (
            lambda steps, substs, output, env, jobs: driver._run_build_steps(
                steps, substs, output, env
            )
        )
        driver.run_process.side_effect = lambda args, **kwargs: (
            calls.append(("process", args[2])) or 0
        )
        driver._run_make.side_effect = lambda **kwargs: (
            calls.append(("make", kwargs["directory"], kwargs["target"])) or 0
        )
        driver._run_make_build.side_effect = lambda **kwargs: (
            calls.append(("make build", kwargs["build_steps"])) or 0
        )
        monitor = mock.MagicMock(instance_warnings=[], elapsed=0)
        monitor.have_high_finder_usage.return_value = (False, 0)
        backend = mock.MagicMock()
        backend.resolve_targets.side_effect = list
        backend.return_value.post_build.side_effect = lambda *args: args[-1]

        def build_environment(make_extra, substs, env, verbose):
            self.verbose = verbose
            return env or {}

        with mock.patch.multiple(
            building,
            BuildProgressFooter=mock.DEFAULT,
            BuildOutputManager=mock.DEFAULT,
            mkdir=mock.DEFAULT,
            write_buildid=mock.DEFAULT,
            write_source_repo=mock.DEFAULT,
            build_environment=build_environment,
            get_backend_class=lambda name: backend,
        ):
            status = BuildDriver._build(
                driver,
                monitor,
                mock.MagicMock(),
                what=what,
                mach_context=mock.MagicMock(),
                no_completion_messages=True,
                **kwargs,
            )
        self.assertEqual(status, 0)
        return calls

    def test_build_verbose(self):
        for verbose in (False, True):
            self._build(["upload"], {}, verbose=verbose)
            self.assertEqual(self.verbose, verbose)

    def test_build_steps_in_make(self):
        self.assertEqual(self._build(None, ARTIFACT), [("make build", ["artifact"])])

    def test_build_driver_step(self):
        self.assertEqual(
            self._build(["upload"], {}),
            [("process", "mozbuild.action.package_upload")],
        )

    def test_build_step_and_target(self):
        self.assertEqual(
            self._build(["artifact", "package", "upload"], ARTIFACT),
            [
                ("process", "mozbuild.action.artifact_install"),
                ("make", None, "package"),
                ("process", "mozbuild.action.package_upload"),
            ],
        )


class TestRunBuildStepsWithJobserver(unittest.TestCase):
    def _run(self, append_env, makeflags):
        driver = mock.Mock()
        driver._run_build_steps.return_value = 0
        with mock.patch("mozbuild.controller.building.jobserver") as jobserver:
            jobserver.return_value.__enter__.return_value = makeflags
            BuildDriver._run_build_steps_with_jobserver(
                driver, ["check"], {"GMAKE": "make"}, "output", append_env, 8
            )
        return driver._run_build_steps.call_args, jobserver

    def test_run_build_steps_with_jobserver(self):
        call, jobserver = self._run({"FOO": "1"}, "-j8 --jobserver-auth=x")
        jobserver.assert_called_once_with(8, "make")
        self.assertEqual(
            call,
            mock.call(
                ["check"],
                {"GMAKE": "make"},
                "output",
                {"FOO": "1", "MAKEFLAGS": "-j8 --jobserver-auth=x"},
            ),
        )

    def test_run_build_steps_with_inherited_makeflags(self):
        env = {"MAKEFLAGS": "-j8"}
        call, jobserver = self._run(env, None)
        jobserver.assert_not_called()
        self.assertEqual(call, mock.call(["check"], {"GMAKE": "make"}, "output", env))


if __name__ == "__main__":
    mozunit.main()
