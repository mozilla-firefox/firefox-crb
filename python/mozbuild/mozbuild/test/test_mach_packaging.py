# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import contextlib
import inspect
import os
import sys
import tempfile
import unittest
from unittest import mock

import mozpack.path as mozpath
import mozunit

from mozbuild.packaging import package_actions

_CATEGORIES = ("build", "post-build", "misc", "testing", "devenv", "build-dev")


def _load_mach_commands():
    from mach.registrar import Registrar

    for category in _CATEGORIES:
        if category not in Registrar.categories:
            Registrar.register_category(category, category, category)

    from mozbuild import mach_commands

    return mach_commands


mach_commands = _load_mach_commands()

_INVOCATION_ENV = (
    "UPLOAD_DIR",
    "MOZ_FETCHES_DIR",
    "MOZ_CHROME_MULTILOCALE",
    "DESTDIR",
    "MOZ_PKG_DIR",
    "MOZ_SIMPLE_PACKAGE_NAME",
    "MOZ_AUTOMATION",
)


@contextlib.contextmanager
def _environ(values=None):
    values = values or {}
    with mock.patch.dict(os.environ, values):
        for name in _INVOCATION_ENV:
            if name not in values:
                os.environ.pop(name, None)
        yield


_SUBSTS = {
    "MOZ_BUILD_APP": "browser",
    "MOZ_PKG_APPNAME": "firefox",
    "MOZ_PKG_VERSION": "156.0a1",
    "MOZ_PKG_PLATFORM": "linux-x86_64",
    "PKG_SUFFIX": ".tar.xz",
    "MOZ_PKG_DIR_DEFAULT": "firefox",
    "JSSHELL_NAME": "jsshell-linux-x86_64.zip",
    "MOZ_PKG_BINPATH": "bin",
    "MOZ_PKG_RESPATH": "bin",
    "MOZ_PACKAGER_FORMAT": "omni",
    "MOZ_PKG_FORMAT": "XZ",
    "MOZ_PKG_MANIFEST": "/src/browser/installer/package-manifest.in",
    "MOZ_PKG_REMOVALS": "/src/browser/installer/removed-files.in",
    "MOZ_PKG_ALLOWED_DUPES": ["/src/browser/installer/allowed-dupes.mn"],
    "MOZ_CHROME_LOCALE_ENTRIES": ["@RESPATH@/browser/chrome/"],
    "PACKAGE_MANIFEST_DEFINES": "-DMOZ_APP_NAME=firefox",
    "PACKAGE_TOOLKIT_DEFINES": "-DDLL_SUFFIX=.so",
    "ACDEFINES": "-DXP_LINUX=1",
    "NO_PKG_FILES": ["core", "nsinstall"],
    "MOZ_PACKAGER_MINIFY": "1",
    "JAR_COMPRESSION": "none",
    "TAR": "tar",
    "OS_ARCH": "Linux",
    "OS_TARGET": "Linux",
    "MOZ_WIDGET_TOOLKIT": "gtk",
    "MOZ_AUTOMATION": "",
    "MOZ_UI_LOCALE": "en-US",
}


def _context(substs=None, mozconfig=None, **overrides):
    return mock.Mock(
        substs=dict(substs if substs is not None else _SUBSTS),
        topsrcdir="/src",
        topobjdir="/obj",
        distdir="/obj/dist",
        mozconfig={"make_extra": [], "configure_args": None, **(mozconfig or {})},
        **overrides,
    )


@contextlib.contextmanager
def _routed():
    with contextlib.ExitStack() as es:
        es.enter_context(_environ())
        yield {
            "build": es.enter_context(
                mock.patch.object(mach_commands, "_build_targets", return_value=0)
            ),
            "locale": es.enter_context(
                mock.patch.object(mach_commands, "_package_locale", return_value=0)
            ),
        }


class TestBuildTargets(unittest.TestCase):
    def test_build_targets(self):
        context = _context()
        dispatch = context._mach_context.commands.dispatch
        dispatch.return_value = 3

        rc = mach_commands._build_targets(
            context, "package", "upload", append_env={"A": "1"}, verbose=True
        )

        self.assertEqual(rc, 3)
        dispatch.assert_called_once_with(
            "build",
            context._mach_context,
            what=["package", "upload"],
            append_env={"A": "1"},
            verbose=True,
        )

    def test_build_targets_defaults(self):
        context = _context()

        mach_commands._build_targets(context, "install")

        context._mach_context.commands.dispatch.assert_called_once_with(
            "build", context._mach_context, what=["install"]
        )


class TestPackageLocale(unittest.TestCase):
    def _package_locale(self, status):
        context = _context({**_SUBSTS, "PYTHON3": "python3"})
        context.run_process.return_value = status
        with _environ():
            rc = mach_commands._package_locale(
                context, "multi", {"MOZ_CHROME_MULTILOCALE": "de"}
            )
        return rc, context.run_process.call_args_list

    def test_package_locale(self):
        rc, calls = self._package_locale(0)

        self.assertEqual(rc, 0)
        commands = [call.args[0] for call in calls]
        self.assertEqual(
            commands,
            [
                [
                    "python3",
                    "-m",
                    *(step.module for step in action.steps),
                    *(arg.text for step in action.steps for arg in step.args),
                ]
                for action in package_actions(_SUBSTS, "multi")
                if action.category != "upload"
            ],
        )
        self.assertIn(
            [
                "python3",
                "-m",
                "mozbuild.action.package_configured_stage",
                "--ab-cd=multi",
            ],
            commands,
        )
        for call in calls:
            append_env = call.kwargs.pop("append_env")
            self.assertEqual(append_env["MOZ_CHROME_MULTILOCALE"], "de")
            self.assertEqual(
                call.kwargs,
                {"cwd": "/obj", "pass_thru": True, "ensure_exit_code": False},
            )

    def test_package_locale_failure(self):
        rc, calls = self._package_locale(2)

        self.assertEqual((rc, len(calls)), (2, 1))


class TestPackageCommand(unittest.TestCase):
    def test_package(self):
        for verbose in (False, True):
            context = _context()
            with _routed() as calls:
                with mock.patch.object(mach_commands, "_print_package_name"):
                    rc = mach_commands.package(context, verbose=verbose)

            self.assertEqual(rc, 0)
            self.assertEqual(context._run_make.call_count, 0)
            self.assertEqual(
                calls["build"].call_args,
                mock.call(context, "package", verbose=verbose),
            )


class TestInstallCommand(unittest.TestCase):
    @contextlib.contextmanager
    def _desktop(self):
        with mock.patch.object(mach_commands.conditions, "is_android", return_value=0):
            with mock.patch.object(
                mach_commands.conditions, "is_jsshell", return_value=False
            ):
                with mock.patch.object(
                    mach_commands.conditions, "is_ios", return_value=False
                ):
                    yield

    def test_install(self):
        # The platform check comes first, and nothing is built when it fails.
        for unsupported, targets in ((0, ["install"]), (1, [])):
            context = _context()
            with self._desktop(), _routed() as calls:
                with mock.patch(
                    "mozbuild.action.package_install.check_supported",
                    return_value=unsupported,
                ):
                    rc = mach_commands.install(context)

            self.assertEqual(rc, unsupported)
            self.assertEqual(context._run_make.call_count, 0)
            self.assertEqual(
                calls["build"].call_args_list,
                [mock.call(context, target) for target in targets],
            )

    def test_js_standalone(self):
        context = _context({**_SUBSTS, "JS_STANDALONE": "1"})
        context._run_make.return_value = 0
        with self._desktop():
            with _routed() as calls:
                rc = mach_commands.install(context)

        self.assertEqual(rc, 0)
        self.assertEqual(calls["build"].call_count, 0)
        self.assertEqual(context._run_make.call_args.kwargs["target"], "install")


class TestSingleLocaleUpload(unittest.TestCase):
    def test_simple_package_name(self):
        seen = {}

        def capture(**kwargs):
            seen.update(kwargs)
            return 0

        with mock.patch(
            "mozbuild.action.package_upload.package_upload", side_effect=capture
        ):
            rc = mach_commands._package_upload(
                upload_path="/upload/de",
                ab_cd="de",
                simple_package_name="target",
            )

        self.assertEqual(rc, 0)
        self.assertEqual(seen["simple_package_name"], "target")
        self.assertEqual(seen["ab_cd"], "de")

    def test_locales(self):
        context = _context({**_SUBSTS, "BUILD_BACKENDS": ["RecursiveMake"]})
        with contextlib.ExitStack() as es:
            es.enter_context(_environ())
            es.enter_context(mock.patch.object(mach_commands, "ensure_l10n_central"))
            es.enter_context(
                mock.patch(
                    "mozbuild.action.l10n_repackage.uses_local_package",
                    return_value=False,
                )
            )
            upload = es.enter_context(
                mock.patch.object(mach_commands, "_package_upload", return_value=0)
            )
            rc = mach_commands.repackage_single_locales(
                context, locales=["fr", "de"], dest="/upload"
            )

        self.assertEqual(rc, 0)
        self.assertEqual(
            [call.args[0][3:] for call in context.run_process.call_args_list],
            [
                ["build", "export"],
                ["build", "installers-de"],
                ["build", "installers-fr"],
            ],
        )
        self.assertEqual(
            [call.kwargs for call in upload.call_args_list],
            [
                {
                    "upload_path": mozpath.join(os.path.abspath("/upload"), locale),
                    "ab_cd": locale,
                    "simple_package_name": "target",
                }
                for locale in ("de", "fr")
            ],
        )


class TestSnapRepackage(unittest.TestCase):
    def test_stage_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            context = _context({**_SUBSTS, "PYTHON3": "python3"}, bindir=tmp)
            context.run_process.return_value = 3
            with mock.patch.object(
                mach_commands.conditions, "is_firefox", return_value=True
            ):
                with _routed() as calls:
                    rc = mach_commands.repackage_snap(context, snapcraft="snapcraft")

        self.assertEqual(rc, 3)
        # The staged tree is not the declared one, so no target is built.
        calls["build"].assert_not_called()
        stage = context.run_process.call_args
        self.assertEqual(
            stage.args,
            (["python3", "-m", "mozbuild.action.package_configured_stage"],),
        )
        self.assertEqual(
            stage.kwargs["append_env"]["MOZ_PKG_DIR"], "snap/source/usr/lib/firefox"
        )
        self.assertEqual(stage.kwargs["cwd"], "/obj")


class TestBuildSymbols(unittest.TestCase):
    def test_buildsymbols(self):
        context = _context()
        context._mach_context.commands.dispatch.return_value = 2

        self.assertEqual(mach_commands.buildsymbols(context), 2)
        context._mach_context.commands.dispatch.assert_called_once_with(
            "build", context._mach_context, what=["buildsymbols"]
        )


class TestAssembleStagedMacOSBundles(unittest.TestCase):
    def _assemble(self, rc=0):
        with tempfile.TemporaryDirectory() as tmp:
            with open(mozpath.join(tmp, "macos-bundles.json"), "w") as fh:
                fh.write(
                    '{"bundles": ['
                    '{"spec": "/obj/a.bundle.json", "stage": false},'
                    '{"spec": "/obj/b.bundle.json", "stage": true},'
                    '{"spec": "/obj/c.bundle.json", "stage": true}]}'
                )
            context = _context()
            context.topobjdir = tmp
            with mock.patch(
                "mozbuild.action.assemble_macos_bundle.main", return_value=rc
            ) as assemble:
                rc = mach_commands._assemble_staged_macos_bundles(context)
        return rc, assemble.call_args_list

    def test_staged_bundles(self):
        self.assertEqual(
            self._assemble(),
            (0, [mock.call(["/obj/b.bundle.json"]), mock.call(["/obj/c.bundle.json"])]),
        )

    def test_staged_bundle_failure(self):
        self.assertEqual(self._assemble(2), (2, [mock.call(["/obj/b.bundle.json"])]))


class TestGtestCommand(unittest.TestCase):
    def test_gtest_assembly_failure(self):
        context = _context({**_SUBSTS, "MOZ_WIDGET_TOOLKIT": "cocoa"})
        context._mach_context.commands.dispatch.return_value = 0
        args = list(inspect.signature(mach_commands.gtest).parameters)[1:]
        with mock.patch.object(
            mach_commands, "_assemble_staged_macos_bundles", return_value=2
        ) as assemble:
            rc = mach_commands.gtest(context, **dict.fromkeys(args))
        self.assertEqual(rc, 2)
        assemble.assert_called_once_with(context)


class TestMultiLocaleCommand(unittest.TestCase):
    @contextlib.contextmanager
    def _prerequisites(self):
        with mock.patch.object(mach_commands, "ensure_l10n_central"), mock.patch.object(
            mach_commands, "_assemble_staged_macos_bundles", return_value=0
        ) as self.assemble:
            yield

    def _substs(self, **overrides):
        return {
            **_SUBSTS,
            "BUILD_BACKENDS": ["RecursiveMake"],
            **overrides,
        }

    def _locales(self, locales, **substs):
        context = _context(self._substs(**substs))
        with self._prerequisites():
            with _routed() as calls:
                rc = mach_commands.package_l10n(context, locales=locales)
                self.assertNotIn("MOZ_CHROME_MULTILOCALE", os.environ)
        self.assertEqual(rc, 0)
        return calls["build"].call_args_list, calls["locale"].call_args_list, context

    def _append_env(self, locales):
        return {
            "GRADLE_INVOKED_WITHIN_MACH_BUILD": "1",
            "MOZ_CHROME_MULTILOCALE": locales,
        }

    def test_pgo(self):
        context = _context(self._substs(), mozconfig={"configure_args": ["MOZ_PGO=1"]})
        with self._prerequisites(), _routed() as calls:
            rc = mach_commands.package_l10n(context, locales=["de"])
        self.assertEqual(rc, 1)
        self.assertIn("MOZ_PGO=1", context.log.call_args.args[3])
        context.run_process.assert_not_called()
        self.assertEqual(calls["locale"].call_args_list, [])

    def test_locales(self):
        # The locales are sorted, en-US is not listed, and nothing is built.
        for locales, substs, ab_cd, listed in (
            (["fr", "de"], {}, None, "de fr"),
            (["en-US", "de"], {}, None, "de"),
            (["de"], {"MOZ_BUILD_APP": "mobile/android"}, "multi", "de"),
        ):
            build, actions, context = self._locales(locales, **substs)

            self.assertEqual(build, [])
            self.assertEqual(
                actions, [mock.call(context, ab_cd, self._append_env(listed))]
            )
            self.assemble.assert_not_called()

    def test_macos(self):
        context = _context(self._substs(MOZ_WIDGET_TOOLKIT="cocoa"))
        with self._prerequisites():
            with _routed() as calls:
                rc = mach_commands.package_l10n(context, locales=["de"])

        self.assertEqual(rc, 0)
        self.assemble.assert_called_once_with(context)
        calls["locale"].assert_called_once()

    def test_macos_assembly_failure(self):
        context = _context(self._substs(MOZ_WIDGET_TOOLKIT="cocoa"))
        with self._prerequisites():
            self.assemble.return_value = 2
            with _routed() as calls:
                rc = mach_commands.package_l10n(context, locales=["de"])

        self.assertEqual(rc, 2)
        calls["locale"].assert_not_called()

    def test_package_tests(self):
        context = _context(
            self._substs(PYTHON3="python3"),
            mozconfig={"make_extra": ["export UPLOAD_PATH=/upload"]},
        )
        with self._prerequisites():
            with _routed():
                rc = mach_commands.package_l10n(
                    context, locales=["de"], package_tests=True
                )

        self.assertEqual(rc, 0)
        self.assertEqual(
            context.run_process.call_args_list[1:],
            [
                mock.call(
                    ["python3", "-m", "mozbuild.action.package_tests", "--ab-cd=multi"],
                    cwd="/obj",
                    append_env={"UPLOAD_PATH": "/upload"},
                    pass_thru=True,
                    ensure_exit_code=True,
                )
            ],
        )

    def test_chrome(self):
        context = _context(self._substs())
        with self._prerequisites():
            with _routed():
                mach_commands.package_l10n(context, locales=["fr", "en-US", "de"])

        self.assertEqual(
            context.run_process.call_args_list[0],
            mock.call(
                [
                    sys.executable,
                    "/src/mach",
                    "--log-no-times",
                    "build",
                    "--unordered",
                    "--no-completion-messages",
                    "chrome-de",
                    "chrome-fr",
                ],
                cwd="/obj",
                append_env={
                    "GRADLE_INVOKED_WITHIN_MACH_BUILD": "1",
                    "MOZ_CHROME_MULTILOCALE": "de fr",
                },
                pass_thru=True,
                ensure_exit_code=True,
            ),
        )
        context._run_make.assert_not_called()

    def test_chrome_verbose(self):
        context = _context(self._substs())
        with self._prerequisites():
            with _routed():
                mach_commands.package_l10n(context, locales=["de"], verbose=True)

        self.assertEqual(
            context.run_process.call_args_list[0].args[0][3:],
            ["build", "--unordered", "--no-completion-messages", "chrome-de", "-v"],
        )

    def test_upload(self):
        context = _context(
            self._substs(),
            mozconfig={
                "make_extra": [
                    "export UPLOAD_PATH=/up",
                    "export MOZ_SIMPLE_PACKAGE_NAME=target",
                ]
            },
        )
        with mock.patch.object(
            mach_commands, "_package_upload", return_value=0
        ) as upload:
            rc = mach_commands.package_l10n_upload(context)

        self.assertEqual(rc, 0)
        upload.assert_called_once_with(
            upload_path="/up", ab_cd="multi", simple_package_name="target"
        )
        context._run_make.assert_not_called()


if __name__ == "__main__":
    mozunit.main()
