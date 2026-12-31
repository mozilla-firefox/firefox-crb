# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import contextlib
import io
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from typing import NamedTuple
from unittest import mock

import buildconfig
import mozpack.path as mozpath
import mozunit

from mozbuild.action import (
    informulate,
    l10n_merge,
    l10n_stage,
    nsis_build,
    package_analysis_archives,
    package_archive,
    package_configured_langpack,
    package_configured_stage,
    package_dupes,
    package_info,
    package_installer,
    package_langpack,
)
from mozbuild.action import package as package_action
from mozbuild.packaging import NO_PKG_FILES, PackageOptions

_SUBSTS = {
    "MOZ_BUILD_APP": "browser",
    "MOZ_PKG_APPNAME": "firefox",
    "MOZ_PKG_VERSION": "156.0a1",
    "MOZ_PKG_PLATFORM": "win64",
    "PKG_SUFFIX": ".zip",
    "MOZ_PKG_DIR_DEFAULT": "firefox",
    "JSSHELL_NAME": "jsshell-win64.zip",
    "MOZ_PKG_BINPATH": "bin",
    "MOZ_PKG_RESPATH": "bin",
    "MOZ_PACKAGER_FORMAT": "omni",
    "MOZ_PKG_FORMAT": "ZIP",
    "TAR": "tar",
    "OS_ARCH": "WINNT",
    "OS_TARGET": "WINNT",
    "MOZ_WIDGET_TOOLKIT": "windows",
    "COMPILE_ENVIRONMENT": "1",
    "NSIS_SFX_MODULE": "other-licenses/7zstub/firefox/7zSD.Win32.sfx",
    "MAKENSISU": "makensis",
    "MAKENSISU_FLAGS": "-nocd",
    "MOZ_UI_LOCALE": "en-US",
}

_AUTOMATION_SUBSTS = {**_SUBSTS, "MOZ_AUTOMATION": "1"}

_MAC_SUBSTS = {
    **_SUBSTS,
    "MOZ_PKG_PLATFORM": "mac",
    "PKG_SUFFIX": ".dmg",
    "MOZ_PKG_FORMAT": "DMG",
    "MOZ_PKG_BINPATH": "Nightly.app/Contents/MacOS",
    "MOZ_PKG_RESPATH": "Nightly.app/Contents/Resources",
    "MOZ_MACBUNDLE_NAME": "Nightly.app",
    "OS_ARCH": "Darwin",
    "OS_TARGET": "Darwin",
    "MOZ_WIDGET_TOOLKIT": "cocoa",
}

_ANDROID_SUBSTS = {
    **_SUBSTS,
    "MOZ_BUILD_APP": "mobile/android",
    "MOZ_PKG_PLATFORM": "android-arm",
    "PKG_SUFFIX": "",
    "MOZ_PKG_FORMAT": "APK",
    "MOZ_PKG_DIR_DEFAULT": "geckoview",
    "MOZ_PKG_BINPATH": "assets",
    "OS_ARCH": "Linux",
    "OS_TARGET": "Android",
    "MOZ_WIDGET_TOOLKIT": "android",
}

_LANGPACK_SUBSTS = {
    **_SUBSTS,
    "L10NBASEDIR": "/l10n",
    "MOZ_PKG_LANGPACK_LOCALES_DIR": "browser/locales",
    "MOZ_PKG_LANGPACK_SUBDIRS": ["browser"],
    "MOZ_LANGPACK_EID_HOST": "firefox.mozilla.org",
    "MOZ_APP_VERSION": "156.0a1",
    "MOZ_APP_MAXVERSION": "156.*",
    "MOZ_APP_DISPLAYNAME": "Firefox Nightly",
    "PKG_LANGPACK_PATH": "xpi/",
}

_BASENAME = "firefox-156.0a1.en-US.win64"

_STEPS = (
    package_analysis_archives,
    package_archive,
    package_configured_langpack,
    package_configured_stage,
    package_dupes,
    package_info,
    package_installer,
)


@contextlib.contextmanager
def _tools():
    with contextlib.ExitStack() as es:

        def patch(target, name, **kwargs):
            return es.enter_context(mock.patch.object(target, name, **kwargs))

        yield {
            "stage": patch(package_configured_stage, "_stage", return_value=0),
            "find_dupes": patch(package_dupes.find_dupes, "main", return_value=0),
            "subprocess": patch(subprocess, "call", return_value=0),
            "coverage": patch(package_analysis_archives.coverage_packager, "cli"),
            "copyfile": patch(shutil, "copyfile"),
            "index": patch(package_analysis_archives, "_index_archive", return_value=0),
            "archive": patch(package_action, "main", return_value=0),
            "informulate": patch(informulate, "main", return_value=0),
            "nsis_build": patch(nsis_build, "nsis_build", return_value=0),
            "repackage": patch(package_installer, "repackage_installer"),
            "l10n_merge": patch(l10n_merge, "main", return_value=0),
            "l10n_stage": patch(l10n_stage, "main", return_value=0),
            "package_langpack": patch(package_langpack, "main", return_value=0),
        }


def _write_files(root, names):
    for name in names:
        path = os.path.join(root, name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(name)


def _mach(*args):
    return [sys.executable, "/src/mach", *args]


class _Run(NamedTuple):
    rc: int
    calls: dict
    tmp: str


class _StepTestCase(unittest.TestCase):
    def _run(
        self,
        step,
        substs=_SUBSTS,
        environ=None,
        ab_cd=None,
        configure=None,
        chrome_staged=(),
        files=(),
    ):
        """Run ``step`` in a new object directory, which ``@TMP@`` in the
        environment stands for."""
        tmp = mozpath.normsep(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp)
        os.makedirs(os.path.join(tmp, "dist"))
        for staged in chrome_staged:
            os.makedirs(os.path.join(tmp, "dist", "chrome-stage", staged))
        _write_files(tmp, files)
        package = PackageOptions(
            substs=substs,
            topsrcdir="/src",
            topobjdir=tmp,
            environ={
                key: value.replace("@TMP@", tmp)
                for key, value in (environ or {}).items()
            },
            ab_cd=ab_cd,
        )
        with _tools() as calls:
            if configure:
                configure(calls)
            rc = step(package)
        return _Run(rc, calls, tmp)


class _StageTestCase(_StepTestCase):
    def _run(self, status=0, rewrite=0, **kwargs):
        def configure(calls):
            calls["stage"].return_value = status
            calls["subprocess"].return_value = rewrite

        return super()._run(
            package_configured_stage.package_configured_stage,
            configure=configure,
            **kwargs,
        )


class TestStageOptions(_StageTestCase):
    def _stage_kwargs(self, **kwargs):
        run = self._run(**kwargs)
        self.assertEqual(run.rc, 0)
        return run.calls["stage"].call_args.kwargs, run.tmp

    def test_stage_failure(self):
        self.assertEqual(self._run(status=3).rc, 3)

    def test_stage_rewrites_the_sanitizer_libraries(self):
        substs = {**_MAC_SUBSTS, "MOZ_ASAN": "1"}
        for kwargs, rc in (({}, 0), ({"substs": substs, "status": 3}, 3)):
            run = self._run(**kwargs)
            self.assertEqual((run.rc, run.calls["subprocess"].call_count), (rc, 0))
        run = self._run(substs=substs, rewrite=2)

        self.assertEqual(run.rc, 2)
        run.calls["subprocess"].assert_called_once_with([
            sys.executable,
            "/src/build/unix/rewrite_sanitizer_dylib.py",
            f"{run.tmp}/dist/firefox/Nightly.app/Contents/MacOS",
        ])

    def test_stage(self):
        kwargs, tmp = self._stage_kwargs()

        self.assertEqual(
            kwargs,
            {
                "locale_manifest_path": f"{tmp}/browser/installer/locale-manifest.in",
                "base_path": "@RESPATH@",
                "extra_sources": [],
                "contents": None,
                "locales": [],
                "locale_entries": [],
                "source": f"{tmp}/dist",
                "destination": f"{tmp}/dist/firefox",
                "manifest": None,
                "removals": None,
                "defines": ["LPROJ_ROOT=en", "AB_CD=en-US"],
                "no_pkg_files": (*NO_PKG_FILES, "ssltunnel*"),
                "package_format": "omni",
                "non_resources": [],
                "jarlog": None,
                "compress": "deflate",
                "minify": False,
                "minify_js": False,
                "minify_pdfjs": False,
                "ignore_errors": True,
                "ignore_broken_symlinks": True,
            },
        )

    def test_stage_configured(self):
        substs = {
            **_AUTOMATION_SUBSTS,
            "MOZ_PKG_MANIFEST": "/src/browser/installer/package-manifest.in",
            "MOZ_PKG_REMOVALS": "/src/browser/installer/removed-files.in",
            "MOZ_CHROME_LOCALE_ENTRIES": ["@RESPATH@/browser/chrome/"],
            "PACKAGE_MANIFEST_DEFINES": "-DMOZ_APP_NAME=firefox",
            "PACKAGE_TOOLKIT_DEFINES": "-DDLL_SUFFIX=.so",
            "ACDEFINES": "-DXP_LINUX=1",
            "NON_OMNIJAR_FILES": "defaults/pref/channel-prefs.js 'a b'",
            "MOZ_DMD": "1",
            "MOZ_PACKAGER_MINIFY": "1",
            "MOZ_PACKAGER_MINIFY_JS": "1",
            "MOZ_PACKAGER_MINIFY_PDFJS": "1",
            "JAR_COMPRESSION": "none",
            "MOZ_PKG_FATAL_WARNINGS": "1",
            "MOZ_UI_LOCALE": "fr-CA",
        }
        kwargs, tmp = self._stage_kwargs(
            substs=substs,
            environ={"MOZ_PKG_DIR": "custom"},
            files=["jarlog/fr-CA.log"],
        )

        self.assertEqual(
            kwargs,
            {
                "locale_manifest_path": f"{tmp}/browser/installer/locale-manifest.in",
                "base_path": "@RESPATH@",
                "locales": [],
                "extra_sources": [],
                "contents": None,
                "locale_entries": ["@RESPATH@/browser/chrome/"],
                "source": f"{tmp}/dist",
                "destination": f"{tmp}/dist/custom",
                "manifest": "/src/browser/installer/package-manifest.in",
                "removals": "/src/browser/installer/removed-files.in",
                "defines": [
                    "MOZ_APP_NAME=firefox",
                    "DLL_SUFFIX=.so",
                    "LPROJ_ROOT=fr",
                    "XP_LINUX=1",
                    "AB_CD=fr-CA",
                ],
                "no_pkg_files": (*NO_PKG_FILES, "SmokeDMD"),
                "package_format": "omni",
                "non_resources": ["defaults/pref/channel-prefs.js", "a b"],
                "jarlog": f"{tmp}/jarlog/fr-CA.log",
                "compress": "none",
                "minify": True,
                "minify_js": True,
                "minify_pdfjs": True,
                "ignore_errors": False,
                "ignore_broken_symlinks": False,
            },
        )

    def test_stage_locale(self):
        kwargs, _ = self._stage_kwargs(ab_cd="multi")

        self.assertEqual(kwargs["defines"], ["LPROJ_ROOT=multi", "AB_CD=multi"])

    def test_stage_non_resources_flat(self):
        substs = {
            **_SUBSTS,
            "MOZ_PACKAGER_FORMAT": "flat",
            "NON_OMNIJAR_FILES": "defaults/pref/channel-prefs.js",
        }
        kwargs, _ = self._stage_kwargs(substs=substs)

        self.assertEqual(kwargs["non_resources"], [])

    def test_stage_jarlog_configured(self):
        substs = {**_SUBSTS, "PGO_JARLOG_PATH": "/absent/en-US.log"}
        kwargs, _ = self._stage_kwargs(substs=substs, files=["jarlog/en-US.log"])

        self.assertIsNone(kwargs["jarlog"])

    def test_stage_fatal_warnings_environment(self):
        substs = {**_SUBSTS, "MOZ_PKG_FATAL_WARNINGS": "1"}
        kwargs, _ = self._stage_kwargs(
            substs=substs, environ={"MOZ_PKG_FATAL_WARNINGS": "0"}
        )
        self.assertTrue(kwargs["ignore_errors"])

        kwargs, _ = self._stage_kwargs(environ={"MOZ_PKG_FATAL_WARNINGS": "1"})
        self.assertFalse(kwargs["ignore_errors"])

    def test_locale_inputs_respath(self):
        kwargs, tmp = self._stage_kwargs(
            environ={"MOZ_CHROME_MULTILOCALE": "de en-US"},
            chrome_staged=["locale-de/bin", "locale-fr/bin"],
        )

        self.assertEqual(kwargs["locales"], ["de", "en-US"])
        self.assertEqual(
            kwargs["extra_sources"], [f"{tmp}/dist/chrome-stage/locale-de"]
        )
        self.assertEqual(kwargs["contents"], {"bin/res/multilocale.txt": b"de,en-US\n"})

    def test_locale_inputs_manifest_macos(self):
        kwargs, _ = self._stage_kwargs(
            substs={**_MAC_SUBSTS, "MOZ_PKG_MANIFEST": "package-manifest.in"},
            environ={"MOZ_CHROME_MULTILOCALE": "de"},
            chrome_staged=["locale-de/Nightly.app/Contents/Resources"],
        )

        self.assertEqual(
            kwargs["contents"],
            {"Nightly.app/Contents/Resources/res/multilocale.txt": b"de,en-US\n"},
        )

    def test_locale_inputs_en_us(self):
        kwargs, _ = self._stage_kwargs(environ={"MOZ_CHROME_MULTILOCALE": "en-US"})

        self.assertEqual(kwargs["extra_sources"], [])
        self.assertIsNone(kwargs["contents"])

    def test_locale_not_staged(self):
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            rc, calls, tmp = self._run(
                environ={"MOZ_CHROME_MULTILOCALE": "de"},
                chrome_staged=["locale-de/bin.staging"],
            )

        self.assertEqual(rc, 1)
        self.assertEqual(calls["stage"].call_count, 0)
        self.assertEqual(
            err.getvalue(),
            f"No chrome files are staged for locale de in "
            f"{tmp}/dist/chrome-stage/locale-de. Run `./mach build chrome-de` "
            "first.\n",
        )

    def test_locale_inputs_binpath_android(self):
        kwargs, tmp = self._stage_kwargs(substs=_ANDROID_SUBSTS)

        self.assertEqual(kwargs["base_path"], "@BINPATH@")
        self.assertEqual(
            kwargs["locale_manifest_path"],
            f"{tmp}/mobile/android/installer/locale-manifest.in",
        )

    def test_stage_destination_bundle(self):
        kwargs, tmp = self._stage_kwargs(substs=_MAC_SUBSTS)

        self.assertEqual(
            kwargs["destination"], f"{tmp}/dist/firefox/Nightly.app/Contents/MacOS"
        )

    def test_stage_destination_bundle_manifest(self):
        kwargs, tmp = self._stage_kwargs(
            substs={**_MAC_SUBSTS, "MOZ_PKG_MANIFEST": "package-manifest.in"}
        )

        self.assertEqual(kwargs["destination"], f"{tmp}/dist/firefox")
        self.assertEqual(kwargs["no_pkg_files"], NO_PKG_FILES)


_SYMBOLS = f"{_BASENAME}.crashreporter-symbols"


class TestStageChecks(_StageTestCase):
    def _check(self, substs, **kwargs):
        """Whether staging succeeded and ran, and what it wrote to stderr."""
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            run = self._run(substs=substs, **kwargs)
        outcome = (run.rc, run.calls["stage"].call_count)
        return outcome, err.getvalue().replace(run.tmp, "@TMP@")

    def _symbols(self, kind="1", **kwargs):
        return self._check(
            {**_AUTOMATION_SUBSTS, "MOZ_ARTIFACT_BUILD_SYMBOLS": kind}, **kwargs
        )

    def test_symbol_archives(self):
        for kind, files in (
            ("full", [f"{_SYMBOLS}.zip", f"{_SYMBOLS}-full.tar.zst"]),
            ("1", [f"{_SYMBOLS}.zip"]),
        ):
            outcome, _ = self._symbols(
                kind=kind, environ={"UPLOAD_DIR": "@TMP@"}, files=files
            )

            self.assertEqual(outcome, (0, 1), kind)

    def test_symbol_archives_missing(self):
        for kind, files, missing in (
            ("full", [f"{_SYMBOLS}.zip"], f"{_SYMBOLS}-full.tar.zst"),
            ("1", [], f"{_SYMBOLS}.zip"),
        ):
            outcome, err = self._symbols(
                kind=kind, environ={"UPLOAD_DIR": "@TMP@"}, files=files
            )

            self.assertEqual(outcome, (1, 0), kind)
            self.assertIn(f"Expected symbol archive @TMP@/{missing} not found", err)

    def test_symbol_archives_no_upload_dir(self):
        outcome, err = self._symbols()

        self.assertEqual(outcome, (1, 0))
        self.assertIn("UPLOAD_DIR is not set", err)

    def test_symbol_archives_not_automation(self):
        outcome, _ = self._check({**_SUBSTS, "MOZ_ARTIFACT_BUILD_SYMBOLS": "1"})

        self.assertEqual(outcome, (0, 1))

    def test_mozsearch_no_fetches_dir(self):
        outcome, err = self._check({**_SUBSTS, "ENABLE_MOZSEARCH_PLUGIN": "1"})

        self.assertEqual(outcome, (1, 0))
        self.assertIn("MOZ_FETCHES_DIR is not set", err)


class TestStage(unittest.TestCase):
    def _stage(self, tmp, status=0, **kwargs):
        with mock.patch.object(
            package_configured_stage, "package_stage", return_value=status
        ) as staged:
            rc = package_configured_stage._stage(
                locale_manifest_path=os.path.join(tmp, "locale-manifest.in"),
                base_path="@RESPATH@",
                source=os.path.join(tmp, "dist"),
                destination=os.path.join(tmp, "dist", "firefox"),
                **kwargs,
            )
        return rc, staged

    def test_locale_inputs(self):
        with tempfile.TemporaryDirectory() as tmp:
            rc, _ = self._stage(
                tmp, locales=["de", "fr"], locale_entries=["@RESPATH@/chrome/"]
            )

            self.assertEqual(rc, 0)
            with open(os.path.join(tmp, "locale-manifest.in"), encoding="utf-8") as f:
                self.assertEqual(
                    f.read(),
                    "\n".join([
                        "",
                        "[multilocale]",
                        "@RESPATH@/res/multilocale.txt",
                        "@RESPATH@/chrome/de@JAREXT@",
                        "@RESPATH@/chrome/de.manifest",
                        "@RESPATH@/chrome/fr@JAREXT@",
                        "@RESPATH@/chrome/fr.manifest",
                        "@RESPATH@/chrome/en-US@JAREXT@",
                        "@RESPATH@/chrome/en-US.manifest",
                        "",
                    ]),
                )

    def test_locale_manifest_define(self):
        with tempfile.TemporaryDirectory() as tmp:
            rc, staged = self._stage(
                tmp, locales=["de"], defines=["AB_CD=de"], minify=True
            )

            self.assertEqual(rc, 0)
            kwargs = staged.call_args.kwargs
            self.assertEqual(
                kwargs["defines"],
                [
                    "PKG_LOCALE_MANIFEST=" + os.path.join(tmp, "locale-manifest.in"),
                    "AB_CD=de",
                ],
            )
            self.assertEqual(kwargs["source"], os.path.join(tmp, "dist"))
            self.assertEqual(
                kwargs["destination"], os.path.join(tmp, "dist", "firefox")
            )
            self.assertTrue(kwargs["minify"])

    def test_return_code(self):
        with tempfile.TemporaryDirectory() as tmp:
            rc, _ = self._stage(tmp, status=2, locales=["en-US"])

            self.assertEqual(rc, 2)


class TestDupes(_StepTestCase):
    def test_dupes(self):
        substs = {
            **_AUTOMATION_SUBSTS,
            "PACKAGE_MANIFEST_DEFINES": "-DMOZ_APP_NAME=firefox",
            "MOZ_PKG_WARN_DUPES": "1",
            "MOZ_PKG_ALLOWED_DUPES": ["browser/dupes.txt", "suite/dupes.txt"],
        }
        rc, calls, tmp = self._run(package_dupes.package_dupes, substs=substs)

        self.assertEqual(rc, 0)
        self.assertEqual(
            calls["find_dupes"].call_args.args[0],
            [
                "-DMOZ_APP_NAME=firefox",
                "-DLPROJ_ROOT=en",
                "-DAB_CD=en-US",
                "-w",
                "-f",
                "browser/dupes.txt",
                "-f",
                "suite/dupes.txt",
                f"{tmp}/dist/firefox",
            ],
        )

    def test_dupes_locale(self):
        run = self._run(package_dupes.package_dupes, ab_cd="fr-CA")

        self.assertEqual(
            run.calls["find_dupes"].call_args.args[0],
            ["-DLPROJ_ROOT=fr", "-DAB_CD=fr-CA", f"{run.tmp}/dist/firefox"],
        )

    def test_dupes_not_a_define(self):
        substs = {**_AUTOMATION_SUBSTS, "PACKAGE_MANIFEST_DEFINES": "-UMOZ_APP_NAME"}

        with self.assertRaisesRegex(
            ValueError, "expected a -D define, got -UMOZ_APP_NAME"
        ):
            self._run(package_dupes.package_dupes, substs=substs)

    def test_dupes_failure(self):
        def fail(calls):
            calls["find_dupes"].return_value = 1

        run = self._run(
            package_dupes.package_dupes, substs=_AUTOMATION_SUBSTS, configure=fail
        )

        self.assertEqual(run.rc, 1)


def _package_name(tmp):
    with open(os.path.join(tmp, "dist", "package_name.txt"), "rb") as f:
        return f.read()


class TestArchive(_StepTestCase):
    def _argv(self, tmp, *extra):
        return [
            "--format",
            "ZIP",
            "--cwd",
            f"{tmp}/dist",
            "--pkg-dir",
            "firefox",
            "--basename",
            _BASENAME,
            "--tar",
            "tar",
            *extra,
        ]

    def test_archive(self):
        rc, calls, tmp = self._run(package_archive.package_archive)

        self.assertEqual(rc, 0)
        self.assertEqual(calls["archive"].call_args.args[0], self._argv(tmp))
        self.assertEqual(_package_name(tmp), f"{_BASENAME}.zip\n".encode())

    def test_archive_apk(self):
        run = self._run(package_archive.package_archive, substs=_ANDROID_SUBSTS)

        self.assertEqual(run.calls["archive"].call_count, 0)
        self.assertEqual(_package_name(run.tmp), b"firefox-156.0a1.en-US.android-arm\n")

    def test_archive_extra_args(self):
        substs = {
            **_SUBSTS,
            "MOZ_PACKAGE_EXTRA_ARGS": "--app-name 'Firefox Nightly.app'",
        }
        run = self._run(package_archive.package_archive, substs=substs)

        self.assertEqual(
            run.calls["archive"].call_args.args[0],
            self._argv(run.tmp, "--app-name", "Firefox Nightly.app"),
        )

    def test_archive_failure(self):
        def fail(calls):
            calls["archive"].return_value = 2

        run = self._run(package_archive.package_archive, configure=fail)

        self.assertEqual(run.rc, 2)
        self.assertFalse(
            os.path.exists(os.path.join(run.tmp, "dist", "package_name.txt"))
        )


class TestInstaller(_StepTestCase):
    def _instgen(self, tmp):
        return os.path.join(
            os.path.normpath(tmp), "browser", "installer", "windows", "instgen"
        )

    def test_installer(self):
        rc, calls, tmp = self._run(package_installer.package_installer)

        self.assertEqual(rc, 0)
        self.assertEqual(
            [call.kwargs["nsi"] for call in calls["nsis_build"].call_args_list],
            ["installer.nsi"],
        )
        self.assertEqual(
            str(calls["nsis_build"].call_args.kwargs["config_dir"]),
            self._instgen(tmp),
        )
        self.assertEqual(
            calls["nsis_build"].call_args.kwargs["buildid_header"].name, "buildid.h"
        )
        self.assertEqual(
            calls["repackage"].call_args_list,
            [
                mock.call(
                    topsrcdir="/src",
                    tag="/src/browser/installer/windows/app.tag",
                    setupexe=os.path.join(self._instgen(tmp), "setup.exe"),
                    package=f"{tmp}/dist/{_BASENAME}.zip",
                    output=f"{tmp}/dist/{_BASENAME}.installer.exe",
                    package_name="firefox",
                    sfx_stub="other-licenses/7zstub/firefox/7zSD.Win32.sfx",
                    use_upx=False,
                )
            ],
        )

    def test_installer_stub(self):
        substs = {**_SUBSTS, "MOZ_STUB_INSTALLER": "1"}
        run = self._run(package_installer.package_installer, substs=substs)
        calls, tmp = run.calls, run.tmp

        self.assertEqual(
            [call.kwargs["nsi"] for call in calls["nsis_build"].call_args_list],
            ["installer.nsi", "stub.nsi"],
        )
        self.assertEqual(calls["repackage"].call_count, 2)
        self.assertEqual(
            calls["repackage"].call_args,
            mock.call(
                topsrcdir="/src",
                tag="/src/browser/installer/windows/stub.tag",
                setupexe=os.path.join(self._instgen(tmp), "setup-stub.exe"),
                package=None,
                output=f"{tmp}/dist/{_BASENAME}.installer-stub.exe",
                package_name=None,
                sfx_stub="other-licenses/7zstub/firefox/7zSD.Win32.sfx",
                use_upx=False,
            ),
        )

    def test_installer_automation(self):
        substs = {**_AUTOMATION_SUBSTS, "MOZ_STUB_INSTALLER": "1"}
        run = self._run(package_installer.package_installer, substs=substs)

        self.assertEqual(run.rc, 0)
        self.assertEqual(
            [call.kwargs["nsi"] for call in run.calls["nsis_build"].call_args_list],
            ["installer.nsi", "stub.nsi"],
        )
        self.assertEqual(run.calls["repackage"].call_count, 0)

    def test_installer_failure(self):
        def fail(calls):
            calls["nsis_build"].return_value = 4

        run = self._run(package_installer.package_installer, configure=fail)

        self.assertEqual(run.rc, 4)
        self.assertEqual(run.calls["repackage"].call_count, 0)


class TestInfo(_StepTestCase):
    def _argv(self, tmp, basename, *package):
        return [
            f"{tmp}/dist/{basename}.json",
            f"{tmp}/dist/buildhub.json",
            f"{tmp}/dist/{basename}_info.txt",
            "--ab-cd=en-US",
            *package,
        ]

    def test_info(self):
        rc, calls, tmp = self._run(package_info.package_info)

        self.assertEqual(rc, 0)
        self.assertEqual(
            calls["copyfile"].call_args.args,
            (f"{tmp}/mozinfo.json", f"{tmp}/dist/{_BASENAME}.mozinfo.json"),
        )
        self.assertEqual(
            calls["informulate"].call_args.args[0],
            self._argv(
                tmp,
                _BASENAME,
                f"--package={tmp}/dist/{_BASENAME}.zip",
                f"--installer={tmp}/dist/{_BASENAME}.installer.exe",
            ),
        )

    def test_info_android(self):
        basename = "firefox-156.0a1.en-US.android-arm"
        for substs, package in (
            ({}, ["--no-download"]),
            (
                {"MOZ_ANDROID_WITH_FENNEC": "1"},
                [f"--package=@TMP@/dist/{basename}", "--installer="],
            ),
        ):
            run = self._run(
                package_info.package_info, substs={**_ANDROID_SUBSTS, **substs}
            )

            self.assertEqual(
                run.calls["informulate"].call_args.args[0],
                self._argv(
                    run.tmp, basename, *(p.replace("@TMP@", run.tmp) for p in package)
                ),
            )


class TestLangpack(_StepTestCase):
    def _run(self, **kwargs):
        return super()._run(
            package_configured_langpack.package_configured_langpack,
            substs=_LANGPACK_SUBSTS,
            **kwargs,
        )

    def _package_langpack_argv(self, tmp, ab_cd, metadata):
        return [
            f"--locale={ab_cd}",
            f"--xpi-stage={tmp}/dist/xpi-stage/locale-{ab_cd}",
            f"--metadata={metadata}",
            f"--output={tmp}/dist/xpi/firefox-156.0a1.{ab_cd}.langpack.xpi",
            f"--eid=langpack-{ab_cd}@firefox.mozilla.org",
            "--app-version=156.0a1",
            "--max-app-ver=156.*",
            "--app-name=Firefox Nightly",
            "--l10n-basedir=/l10n",
            "--include=chrome",
            "--include=localization",
            "--include=browser",
        ]

    def _l10n_stage_argv(self, tmp, ab_cd):
        return [
            f"--locale={ab_cd}",
            f"--manifest={tmp}/l10n-manifest.json",
            f"--merge-tree={tmp}/browser/locales/merge-dir/{ab_cd}",
            f"--dest={tmp}/dist/xpi-stage/locale-{ab_cd}",
            "--topsrcdir=/src",
            f"--topobjdir={tmp}",
        ]

    def test_langpack(self):
        rc, calls, tmp = self._run()

        self.assertEqual(rc, 0)
        self.assertEqual(calls["l10n_merge"].call_count, 0)
        self.assertEqual(
            calls["l10n_stage"].call_args.args[0], self._l10n_stage_argv(tmp, "en-US")
        )
        self.assertEqual(
            calls["package_langpack"].call_args.args[0],
            self._package_langpack_argv(
                tmp, "en-US", "/src/browser/locales/en-US/langpack-metadata.ftl"
            ),
        )

    def test_langpack_other_locale(self):
        rc, calls, tmp = self._run(ab_cd="de")

        self.assertEqual(rc, 0)
        self.assertEqual(
            calls["l10n_merge"].call_args.args[0],
            [
                "--locale=de",
                "--config=/src/browser/locales/l10n.toml",
                "--l10n-base=/l10n",
                f"--target={tmp}/browser/locales/merge-dir",
            ],
        )
        self.assertEqual(
            calls["l10n_stage"].call_args.args[0], self._l10n_stage_argv(tmp, "de")
        )
        self.assertEqual(
            calls["package_langpack"].call_args.args[0],
            self._package_langpack_argv(
                tmp,
                "de",
                f"{tmp}/browser/locales/merge-dir/de/browser/langpack-metadata.ftl",
            ),
        )

    def test_langpack_merge_failure(self):
        def fail(calls):
            calls["l10n_merge"].return_value = 2

        run = self._run(configure=fail, ab_cd="de")

        self.assertEqual(run.rc, 2)
        self.assertEqual(run.calls["l10n_stage"].call_count, 0)
        self.assertEqual(run.calls["package_langpack"].call_count, 0)

    def test_langpack_stage_failure(self):
        def fail(calls):
            calls["l10n_stage"].return_value = 3

        run = self._run(configure=fail)

        self.assertEqual(run.rc, 3)
        self.assertEqual(run.calls["package_langpack"].call_count, 0)


_MOZSEARCH_SUBSTS = {**_SUBSTS, "ENABLE_MOZSEARCH_PLUGIN": "1"}
_FETCHES = {"MOZ_FETCHES_DIR": "/fetches"}


class TestAnalysisArchives(_StepTestCase):
    def _run(self, **kwargs):
        return super()._run(
            package_analysis_archives.package_analysis_archives, **kwargs
        )

    _CHROME_MAP = mock.call(_mach("build-backend", "-b", "ChromeMap"), cwd=None)

    def test_chrome_map(self):
        run = self._run()

        self.assertEqual(run.rc, 0)
        self.assertEqual(run.calls["subprocess"].call_args_list, [self._CHROME_MAP])
        for name in ("coverage", "index", "copyfile"):
            self.assertEqual(run.calls[name].call_count, 0, name)

    def test_chrome_map_failure(self):
        def fail(calls):
            calls["subprocess"].return_value = 1

        run = self._run(substs={**_SUBSTS, "MOZ_CODE_COVERAGE": "1"}, configure=fail)

        self.assertEqual(run.rc, 1)
        self.assertEqual(run.calls["coverage"].call_count, 0)

    def test_code_coverage(self):
        rc, calls, tmp = self._run(substs={**_SUBSTS, "MOZ_CODE_COVERAGE": "1"})

        self.assertEqual(rc, 0)
        self.assertEqual(
            calls["coverage"].call_args.args[0],
            ["--output-file", f"{tmp}/dist/{_BASENAME}.code-coverage-gcno.zip"],
        )
        self.assertEqual(calls["index"].call_count, 0)

    def test_mozsearch(self):
        rc, calls, tmp = self._run(substs=_MOZSEARCH_SUBSTS, environ=_FETCHES)

        self.assertEqual(rc, 0)
        config = f"{tmp}/rust-analyzer.json"
        chrome_map, analyzer_config, scip = calls["subprocess"].call_args_list
        self.assertEqual(chrome_map, self._CHROME_MAP)
        self.assertEqual(
            analyzer_config,
            mock.call(_mach("rust-analyzer-config", "-o", config), cwd="/src"),
        )
        self.assertEqual(
            scip.args,
            (
                [
                    "/fetches/rust-analyzer/bin/rust-analyzer",
                    "scip",
                    ".",
                    "--config-path",
                    config,
                ],
            ),
        )
        self.assertEqual(scip.kwargs["cwd"], "/src")
        self.assertEqual(scip.kwargs["env"]["CARGO"], "/fetches/rustc/bin/cargo")
        self.assertEqual(scip.kwargs["env"]["RUSTC"], "/fetches/rustc/bin/rustc")
        base = f"{tmp}/dist/{_BASENAME}"
        self.assertEqual(
            [call.args for call in calls["index"].call_args_list],
            [
                (f"{tmp}/mozsearch_index", f"{base}.mozsearch-index.zip"),
                ("/src", f"{base}.mozsearch-scip-index.zip", ["index.scip"]),
            ],
        )
        self.assertEqual(
            calls["copyfile"].call_args.args,
            (
                f"{tmp}/_build_manifests/install/dist_include",
                f"{base}.mozsearch-distinclude.map",
            ),
        )
        self.assertEqual(calls["coverage"].call_count, 0)

    def test_mozsearch_no_fetches_dir(self):
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            run = self._run(substs=_MOZSEARCH_SUBSTS)

        self.assertEqual(run.rc, 1)
        self.assertEqual(run.calls["subprocess"].call_count, 0)
        self.assertIn("MOZ_FETCHES_DIR is not set", err.getvalue())

    def test_mozsearch_index_failure(self):
        def fail(calls):
            calls["index"].return_value = 1

        run = self._run(substs=_MOZSEARCH_SUBSTS, environ=_FETCHES, configure=fail)

        self.assertEqual(run.rc, 1)
        self.assertEqual(run.calls["copyfile"].call_count, 0)

    def test_scip_index(self):
        # The SCIP index is the second archive, written when the analyzer succeeds.
        for status, archives in ((0, 2), (3, 1)):

            def analyzer(calls, status=status):
                def call(argv, cwd=None, env=None):
                    if "/src/mach" not in argv:
                        return status
                    if "rust-analyzer-config" in argv:
                        config = argv[argv.index("-o") + 1]
                        with open(config, "w", encoding="utf-8") as f:
                            f.write("{}")
                    return 0

                calls["subprocess"].side_effect = call

            run = self._run(
                substs=_MOZSEARCH_SUBSTS, environ=_FETCHES, configure=analyzer
            )

            self.assertEqual(
                (run.rc, run.calls["index"].call_count), (status, archives)
            )
            self.assertFalse(
                os.path.exists(os.path.join(run.tmp, "rust-analyzer.json"))
            )

    def test_java_index(self):
        substs = {**_ANDROID_SUBSTS, "ENABLE_MOZSEARCH_PLUGIN": "1"}
        rc, calls, tmp = self._run(substs=substs, environ=_FETCHES)

        self.assertEqual(rc, 0)
        self.assertEqual(
            calls["subprocess"].call_args,
            mock.call(_mach("android", "compile-all"), cwd="/src"),
        )
        self.assertEqual(
            calls["index"].call_args.args,
            (
                f"{tmp}/mozsearch_java_index",
                f"{tmp}/dist/firefox-156.0a1.en-US.android-arm"
                ".mozsearch-java-index.zip",
            ),
        )

    def test_java_index_compile_failure(self):
        def fail(calls):
            calls["subprocess"].side_effect = lambda argv, **kwargs: int(
                argv == _mach("android", "compile-all")
            )

        substs = {**_ANDROID_SUBSTS, "ENABLE_MOZSEARCH_PLUGIN": "1"}
        run = self._run(substs=substs, environ=_FETCHES, configure=fail)

        self.assertEqual(run.rc, 1)
        self.assertEqual(run.calls["index"].call_count, 2)


class TestIndexArchive(unittest.TestCase):
    def _entries(self, archive):
        with zipfile.ZipFile(archive) as zf:
            return [(i.filename, i.compress_type) for i in zf.infolist()]

    def test_index_archive(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = os.path.join(tmp, "index")
            _write_files(source, ["top.txt", ".hidden", "sub/.dot", "sub/a.txt"])
            output = os.path.join(tmp, "index.zip")

            self.assertEqual(
                package_analysis_archives._index_archive(source, output), 0
            )

            self.assertEqual(
                self._entries(output),
                [
                    (".hidden", zipfile.ZIP_DEFLATED),
                    ("top.txt", zipfile.ZIP_DEFLATED),
                    ("sub/.dot", zipfile.ZIP_DEFLATED),
                    ("sub/a.txt", zipfile.ZIP_DEFLATED),
                ],
            )

    def test_index_archive_names(self):
        with tempfile.TemporaryDirectory() as tmp:
            _write_files(tmp, ["index.scip", "other.txt"])
            output = os.path.join(tmp, "scip.zip")

            self.assertEqual(
                package_analysis_archives._index_archive(tmp, output, ["index.scip"]),
                0,
            )

            self.assertEqual(
                self._entries(output), [("index.scip", zipfile.ZIP_DEFLATED)]
            )

    def test_index_archive_empty(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = os.path.join(tmp, "index")
            os.makedirs(source)
            output = os.path.join(tmp, "index.zip")

            self.assertEqual(
                package_analysis_archives._index_archive(source, output), 1
            )
            self.assertFalse(os.path.exists(output))

    def test_index_archive_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = os.path.join(tmp, "index")
            _write_files(source, ["a.txt"])
            output = os.path.join(tmp, "index.zip")

            with mock.patch.object(
                zipfile.ZipFile, "write", side_effect=OSError("gone")
            ):
                with self.assertRaises(OSError):
                    package_analysis_archives._index_archive(source, output)

            self.assertEqual(os.listdir(tmp), ["index"])


@contextlib.contextmanager
def _configured(environ=None):
    with contextlib.ExitStack() as es:
        es.enter_context(
            mock.patch.multiple(
                buildconfig, substs=_SUBSTS, topsrcdir="/src", topobjdir="/obj"
            )
        )
        es.enter_context(mock.patch.dict(os.environ, environ or {}, clear=True))
        yield


class TestMain(unittest.TestCase):
    def test_main(self):
        for module in _STEPS:
            name = module.__name__.rpartition(".")[2]
            with _configured({"MOZ_PKG_DIR": "staged"}), mock.patch.object(
                module, name, return_value=5
            ) as step:
                rc = module.main(["--ab-cd=de"])

            self.assertEqual(rc, 5, name)
            (package,) = step.call_args.args
            self.assertEqual(
                (package.ab_cd, package.staged, package.topsrcdir),
                ("de", "/obj/dist/staged", "/src"),
                name,
            )

    def test_main_locale_default(self):
        with _configured(), mock.patch.object(
            package_dupes, "package_dupes", return_value=0
        ) as step:
            package_dupes.main([])

        self.assertEqual(step.call_args.args[0].ab_cd, "en-US")

    def test_main_no_abbreviations(self):
        with _configured(), mock.patch.object(
            package_dupes, "package_dupes", return_value=0
        ) as step, self.assertRaises(SystemExit):
            package_dupes.main(["--ab=de"])

        self.assertEqual(step.call_count, 0)


if __name__ == "__main__":
    mozunit.main()
