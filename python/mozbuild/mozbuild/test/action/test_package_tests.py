# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import contextlib
import io
import os
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import mozpack.path as mozpath
import mozunit
from mozpack.manifests import InstallManifest

from mozbuild.action import (
    package_tests,
    package_tests_jsreftest_manifests,
    package_tests_manifest,
    package_tests_stage,
    package_tests_stage_cppunittests,
    package_tests_stage_gtest,
)

SOURCE_FILES = (
    "mach",
    "testing/config/.hidden",
    "testing/config/mozbase_requirements.txt",
    "testing/config/sub/a.txt",
    "python/mach/mach/main.py",
    "testing/tools/mach_test_package_initialize.py",
    "js/src/tests/jsreftest.html",
    "js/src/tests/shell.js",
    "js/src/tests/browser.js",
    "js/src/tests/js-test-driver-end.js",
    "js/src/tests/user.js",
    "js/src/tests/jstests.py",
    "js/src/tests/README.txt",
    "js/src/tests/non262/a.js",
    "js/src/tests/shell/b.js",
    "js/src/tests/test/c.js",
    "js/src/tests/test262/d.js",
    *(
        f"testing/gtest/{name}"
        for name in (
            "gtest_filter_sets.py",
            "gtest_filter_sets.yml",
            "rungtests.py",
            "remotegtests.py",
            "suites.py",
            "mach_test_package_commands.py",
        )
    ),
)

OBJDIR_FILES = (
    "dist/xpi-stage/specialpowers@mozilla.org.xpi/manifest.json",
    "dist/cppunittests/TestA.exe",
    "dist/cppunittests/TestA.pdb",
    "dist/bin/jsapi-tests.exe",
    "dist/bin/jsapi-tests.pdb",
    "dist/bin/dependentlibs.list",
    "dist/bin/dependentlibs.list.gtest",
    "dist/bin/gtest/xul.dll",
    "dist/bin/gtest/xul.dll.buildid.txt",
    "_tests/gtest/dependentlibs.list.gtest",
    "mozinfo.json",
)


class TestPackageTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.topsrcdir = mozpath.join(self._tmp.name, "src")
        self.topobjdir = mozpath.join(self._tmp.name, "obj")
        self.stage = mozpath.join(self.topobjdir, "dist", "test-stage")
        for path in SOURCE_FILES:
            self._write(mozpath.join(self.topsrcdir, path))
        for path in OBJDIR_FILES:
            self._write(mozpath.join(self.topobjdir, path))
        with open(
            mozpath.join(self.topobjdir, "dist/bin/dependentlibs.list"), "w"
        ) as fh:
            fh.write("nss3.dll\nxul.dll\n")

    def tearDown(self):
        self._tmp.cleanup()

    def _write(self, path):
        os.makedirs(mozpath.dirname(path), exist_ok=True)
        with open(path, "w") as fh:
            fh.write(path)

    @contextlib.contextmanager
    def _configured(self, substs):
        with mock.patch.multiple(
            package_tests.buildconfig,
            substs=substs,
            topsrcdir=self.topsrcdir,
            topobjdir=self.topobjdir,
        ):
            yield

    def _stage(self, **substs):
        stagers = {
            "common": package_tests_stage,
            "cppunittest": package_tests_stage_cppunittests,
            "gtest": package_tests_stage_gtest,
        }
        with self._configured(substs), mock.patch.object(
            package_tests.subprocess, "check_call"
        ) as check_call:
            for archive in substs.get("TEST_PKGS_TARZST", []):
                self.assertEqual(stagers[archive].main([f"{self.stage}/{archive}"]), 0)
        return check_call

    def _staged(self):
        return sorted(
            mozpath.relpath(mozpath.join(root, name), self.stage)
            for root, dirs, files in os.walk(self.stage)
            for name in files
            + [d for d in dirs if not os.listdir(mozpath.join(root, d))]
        )

    def test_package_tests_stage(self):
        check_call = self._stage(TEST_PKGS_TARZST=["common"])
        self.assertEqual(
            self._staged(),
            [
                "common/bin/components",
                "common/certs",
                "common/config/mozbase_requirements.txt",
                "common/config/sub/a.txt",
                "common/extensions/specialpowers@mozilla.org.xpi/manifest.json",
                "common/mach",
                "common/modules",
                "common/tools/mach/mach/main.py",
                "common/tools/mach_initialize.py",
            ],
        )
        check_call.assert_not_called()

    def test_package_tests_stage_jstests(self):
        with mock.patch.object(package_tests.subprocess, "check_call") as check_call:
            package_tests.stage_jstests(self.topsrcdir, self.stage)
        jstests = "jsreftest/tests/js/src/tests"
        self.assertEqual(
            [p for p in self._staged() if p.startswith("jsreftest/")],
            [
                f"{jstests}/browser.js",
                f"{jstests}/js-test-driver-end.js",
                f"{jstests}/jsreftest.html",
                f"{jstests}/non262/a.js",
                f"{jstests}/shell.js",
                f"{jstests}/shell/b.js",
                f"{jstests}/test/c.js",
                f"{jstests}/test262/d.js",
                f"{jstests}/user.js",
            ],
        )
        check_call.assert_called_once_with([
            sys.executable,
            mozpath.join(self.topsrcdir, "js/src/tests/jstests.py"),
            "--make-manifests",
            mozpath.join(self.stage, jstests),
        ])

    def test_package_tests_stage_cppunittests(self):
        self._stage(
            TEST_PKGS_TARZST=["common", "cppunittest"],
            COMPILE_ENVIRONMENT=True,
            BIN_SUFFIX=".exe",
            MOZ_COPY_PDBS=True,
        )
        self.assertEqual(
            [p for p in self._staged() if p.startswith("cppunittest/")],
            [
                "cppunittest/TestA.exe",
                "cppunittest/TestA.pdb",
                "cppunittest/jsapi-tests.exe",
                "cppunittest/jsapi-tests.pdb",
            ],
        )

    def test_package_tests_stage_cppunittests_strip(self):
        check_call = self._stage(
            TEST_PKGS_TARZST=["common", "cppunittest"],
            COMPILE_ENVIRONMENT=True,
            BIN_SUFFIX=".exe",
            OBJCOPY="objcopy",
            PKG_STRIP=True,
            STRIP_FLAGS=["--strip-debug"],
        )
        dist = mozpath.join(self.topobjdir, "dist")
        dest = mozpath.join(self.stage, "cppunittest")
        self.assertEqual(
            check_call.call_args_list,
            [
                mock.call([
                    "objcopy",
                    "--strip-debug",
                    mozpath.join(dist, "cppunittests", name),
                    mozpath.join(dest, name),
                ])
                for name in ("TestA.exe", "TestA.pdb")
            ]
            + [
                mock.call([
                    "objcopy",
                    "--strip-debug",
                    mozpath.join(dist, "bin", "jsapi-tests.exe"),
                    mozpath.join(dest, "jsapi-tests.exe"),
                ])
            ],
        )

    def test_package_tests_stage_gtest(self):
        check_call = self._stage(
            TEST_PKGS_TARZST=["common", "gtest"], OBJCOPY="objcopy"
        )
        self.assertEqual(
            [p for p in self._staged() if p.startswith("gtest/")],
            [
                "gtest/dependentlibs.list.gtest",
                "gtest/gtest_bin/gtest/xul.dll",
                "gtest/gtest_bin/gtest/xul.dll.buildid.txt",
                "gtest/gtest_filter_sets.py",
                "gtest/gtest_filter_sets.yml",
                "gtest/mach_test_package_commands.py",
                "gtest/mozinfo.json",
                "gtest/remotegtests.py",
                "gtest/rungtests.py",
                "gtest/suites.py",
            ],
        )
        check_call.assert_not_called()

    def test_package_tests_stage_gtest_strip(self):
        check_call = self._stage(
            TEST_PKGS_TARZST=["common", "gtest"], OBJCOPY="objcopy", PKG_STRIP=True
        )
        check_call.assert_called_once_with([
            "objcopy",
            "--strip-unneeded",
            mozpath.join(self.topobjdir, "dist/bin/gtest/xul.dll"),
            mozpath.join(self.stage, "gtest/gtest_bin/gtest/xul.dll"),
        ])

    def test_package_tests_stage_gtest_no_buildid(self):
        os.remove(mozpath.join(self.topobjdir, "dist/bin/gtest/xul.dll.buildid.txt"))
        with self.assertRaisesRegex(FileNotFoundError, "No gtest buildid file"):
            self._stage(TEST_PKGS_TARZST=["common", "gtest"])

    def test_package_tests_manifest(self):
        manifest = mozpath.join(self.topobjdir, "dist", "test_packages.json")
        self._write(manifest)
        substs = {
            "JSSHELL_NAME": "jsshell.zip",
            "TEST_PKGS_TARZST": ["common", "xpcshell"],
        }
        with self._configured(substs), mock.patch.object(
            package_tests.subprocess, "check_call"
        ) as check_call:
            package_tests_manifest.main(["firefox", manifest])
        self.assertFalse(os.path.exists(manifest))
        check_call.assert_called_once_with([
            sys.executable,
            mozpath.join(self.topsrcdir, "build", "gen_test_packages_manifest.py"),
            "--jsshell",
            "jsshell.zip",
            "--dest-file",
            manifest,
            "--common",
            "firefox.common.tests.tar.zst",
            "--xpcshell",
            "firefox.xpcshell.tests.tar.zst",
        ])

    def test_package_tests_stage_clears_directory(self):
        for archive, other in (("cppunittest", "gtest"), ("gtest", "cppunittest")):
            with self.subTest(archive=archive):
                stale = ("common/stale.txt", f"{archive}/stale.txt")
                for path in (*stale, f"{other}/kept.txt"):
                    self._write(mozpath.join(self.stage, path))
                self._stage(TEST_PKGS_TARZST=["common", archive], BIN_SUFFIX=".exe")
                staged = self._staged()
                self.assertEqual([path for path in stale if path in staged], [])
                self.assertIn(f"{other}/kept.txt", staged)

    def test_package_tests_action_failure(self):
        substs = {
            "JSSHELL_NAME": "jsshell.zip",
            "OBJCOPY": "objcopy",
            "PKG_STRIP": "1",
            "BIN_SUFFIX": ".exe",
        }
        for module, argv in (
            (package_tests_stage_cppunittests, [f"{self.stage}/cppunittest"]),
            (package_tests_stage_gtest, [f"{self.stage}/gtest"]),
            (package_tests_manifest, ["firefox", f"{self.stage}/test_packages.json"]),
            (package_tests_jsreftest_manifests, [f"{self.stage}/manifests"]),
        ):
            with self.subTest(module=module.__name__), self._configured(
                substs
            ), mock.patch.object(
                package_tests.subprocess,
                "check_call",
                side_effect=subprocess.CalledProcessError(3, []),
            ):
                self.assertEqual(module.main(argv), 3)

    def test_package_tests_jsreftest_manifests(self):
        dest = mozpath.join(self.topobjdir, "js/src/tests/jsreftest-manifests")
        self._write(mozpath.join(dest, "stale.list"))
        with self._configured({}), mock.patch.object(
            package_tests.subprocess, "check_call"
        ) as check_call:
            package_tests_jsreftest_manifests.main([dest])
        self.assertFalse(os.path.exists(dest))
        check_call.assert_called_once_with([
            sys.executable,
            mozpath.join(self.topsrcdir, "js/src/tests/jstests.py"),
            "--make-manifests",
            dest,
        ])

    def test_package_tests_install_test_files(self):
        source = mozpath.join(self.topsrcdir, "testing", "xpcshell", "head.js")
        self._write(source)
        manifest = InstallManifest()
        manifest.add_copy(source, "xpcshell/head.js")
        manifest.write(
            path=mozpath.join(
                self.topobjdir, "_build_manifests", "install", "_test_files"
            )
        )
        package_tests.install_all_test_files(self.topobjdir)
        self.assertEqual(
            sorted(
                mozpath.relpath(mozpath.join(root, name), self.topobjdir)
                for root, _, files in os.walk(mozpath.join(self.topobjdir, "_tests"))
                for name in files
            ),
            ["_tests/gtest/dependentlibs.list.gtest", "_tests/xpcshell/head.js"],
        )
        track = InstallManifest(
            path=mozpath.join(self.topobjdir, "install__test_files.track")
        )
        self.assertEqual(len(track), 1)
        self.assertIn("xpcshell/head.js", track)


class TestPackageTestsMain(unittest.TestCase):
    SUBSTS = {
        "MOZ_PKG_APPNAME": "firefox",
        "MOZ_PKG_VERSION": "156.0a1",
        "MOZ_PKG_PLATFORM": "linux-x86_64",
        "PKG_SUFFIX": ".tar.xz",
        "MOZ_PKG_DIR_DEFAULT": "firefox",
        "JSSHELL_NAME": "jsshell.zip",
        "TEST_PKGS_TARZST": ["common"],
    }

    def _main(
        self,
        environ,
        download_status=0,
        argv=(),
        stage_error=None,
        packages=("common",),
        manifests_error=None,
        archive_status=0,
        substs=None,
    ):
        substs = {**self.SUBSTS, "TEST_PKGS_TARZST": list(packages), **(substs or {})}
        with contextlib.ExitStack() as es:
            es.enter_context(
                mock.patch.object(package_tests.buildconfig, "substs", substs)
            )
            es.enter_context(
                mock.patch.object(package_tests.buildconfig, "topsrcdir", "/src")
            )
            es.enter_context(
                mock.patch.object(package_tests.buildconfig, "topobjdir", "/obj")
            )
            self.install = es.enter_context(
                mock.patch.object(package_tests, "install_all_test_files")
            )
            self.stage = es.enter_context(
                mock.patch.object(package_tests, "stage", side_effect=stage_error)
            )
            manifest = es.enter_context(
                mock.patch.object(package_tests, "write_test_packages_manifest")
            )
            self.download = es.enter_context(
                mock.patch.object(
                    package_tests.download_wpt_manifest,
                    "main",
                    return_value=download_status,
                )
            )
            self.manifests = es.enter_context(
                mock.patch.object(
                    package_tests,
                    "make_jsreftest_manifests",
                    side_effect=manifests_error,
                )
            )
            self.cppunittests = es.enter_context(
                mock.patch.object(package_tests, "stage_cppunittests")
            )
            self.archives = es.enter_context(
                mock.patch.object(
                    package_tests, "write_test_archives", return_value=archive_status
                )
            )
            es.enter_context(mock.patch.dict(os.environ, environ, clear=True))
            self.calls = mock.Mock()
            for name, called in (
                ("install", self.install),
                ("stage", self.stage),
                ("manifest", manifest),
                ("download", self.download),
                ("archives", self.archives),
            ):
                self.calls.attach_mock(called, name)
            return package_tests.main(list(argv))

    BASENAME = "firefox-156.0a1.en-US.linux-x86_64"

    def test_package_tests_main_order(self):
        self._main({}, packages=["common", "web-platform"])
        self.assertEqual(
            [name for name, args, kwargs in self.calls.mock_calls],
            ["install", "stage", "manifest", "download", "archives"],
        )

    def test_package_tests_main(self):
        status = self._main({}, packages=["common", "xpcshell"])
        self.assertEqual(status, 0)
        self.install.assert_called_once_with("/obj")
        self.stage.assert_called_once_with(
            "/src", "/obj/dist", "/obj/dist/test-stage/common"
        )
        self.archives.assert_called_once_with(
            ["common", "xpcshell"], os.path.abspath("/obj/dist"), self.BASENAME, "/obj"
        )

    def test_package_tests_main_upload_path(self):
        self._main({"UPLOAD_PATH": "/upload"})
        self.assertEqual(self.archives.call_args.args[1], os.path.abspath("/upload"))

    def test_package_tests_main_upload_path_empty(self):
        self._main({"UPLOAD_PATH": ""})
        self.assertEqual(self.archives.call_args.args[1], os.path.abspath("/obj/dist"))

    def test_package_tests_main_ab_cd(self):
        self._main({}, argv=["--ab-cd=multi"])
        self.assertEqual(
            self.archives.call_args.args[2], "firefox-156.0a1.multi.linux-x86_64"
        )

    def test_package_tests_main_simple_package_name(self):
        self._main({"MOZ_SIMPLE_PACKAGE_NAME": "target"})
        self.assertEqual(self.archives.call_args.args[2], "target")

    def test_package_tests_main_cppunittests_compile_environment(self):
        self._main({}, packages=["common", "cppunittest"])
        self.cppunittests.assert_not_called()
        self._main(
            {},
            packages=["common", "cppunittest"],
            substs={"COMPILE_ENVIRONMENT": True},
        )
        self.assertEqual(
            self.cppunittests.call_args.args[2], "/obj/dist/test-stage/cppunittest"
        )

    def test_package_tests_main_archive_failure(self):
        status = self._main({}, packages=["common", "xpcshell"], archive_status=3)
        self.assertEqual(status, 3)

    def test_package_tests_write_test_archives(self):
        calls = []

        def call(command, cwd):
            calls.append((command, cwd))
            return 3 if command[-2] == "xpcshell" else 0

        with mock.patch.object(package_tests.subprocess, "call", call), mock.patch(
            "sys.stderr", new_callable=io.StringIO
        ) as stderr:
            status = package_tests.write_test_archives(
                ["common", "xpcshell"], "/upload", "firefox", "/obj"
            )
        self.assertEqual(status, 3)
        self.assertEqual(stderr.getvalue(), "xpcshell failed with status 3\n")
        self.assertCountEqual(
            calls,
            [
                (
                    [
                        sys.executable,
                        "-m",
                        "mozbuild.action.test_archive",
                        name,
                        f"/upload/firefox.{name}.tests.tar.zst",
                    ],
                    "/obj",
                )
                for name in ("common", "xpcshell")
            ],
        )

    def test_package_tests_main_wpt_manifest_failure(self):
        status = self._main({}, download_status=1, packages=["common", "web-platform"])
        self.assertEqual(status, 1)
        self.archives.assert_not_called()

    def test_package_tests_main_wpt_manifest_not_packaged(self):
        status = self._main({}, download_status=1)
        self.assertEqual(status, 0)
        self.download.assert_not_called()

    def test_package_tests_main_jsreftest_manifests(self):
        status = self._main({}, packages=["common", "jsreftest"])
        self.assertEqual(status, 0)
        self.manifests.assert_called_once_with(
            "/src", "/obj/js/src/tests/jsreftest-manifests"
        )

    def test_package_tests_main_jsreftest_manifests_failure(self):
        status = self._main(
            {},
            packages=["common", "jsreftest"],
            manifests_error=package_tests.subprocess.CalledProcessError(2, []),
        )
        self.assertEqual(status, 2)
        self.archives.assert_not_called()

    def test_package_tests_main_stage_failure(self):
        status = self._main(
            {}, stage_error=package_tests.subprocess.CalledProcessError(3, [])
        )
        self.assertEqual(status, 3)
        self.archives.assert_not_called()


if __name__ == "__main__":
    mozunit.main()
