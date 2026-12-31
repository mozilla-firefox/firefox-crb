# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Helpers shared by configure and packaging."""

from __future__ import annotations

import argparse
import os
import shlex
from dataclasses import dataclass, field
from typing import Iterable, Mapping, NamedTuple, Optional, Sequence

import mozpack.path as mozpath
from mozshellutil import quote as shell_quote

from mozbuild.action_model import Action, Arg, Output, RootedPath, Step
from mozbuild.util import get_rust_build_kind

CHROME_STAGE_DIR = "chrome-stage"


def chrome_stage_prefix(substs: Mapping[str, str]) -> str:
    """Where the chrome files are under the chrome stage directory of a locale."""
    return substs["MOZ_PKG_RESPATH"] if substs.get("MOZ_PKG_MANIFEST") else "bin"


NO_PKG_FILES = (
    "core",
    "bsdecho",
    "js",
    "js-config",
    "jscpucfg",
    "viewer",
    "TestGtkEmbed",
    "elf-dynstr-gc",
    "mangle*",
    "maptsv*",
    "mfc*",
    "msdump*",
    "msmap*",
    "nm2tsv*",
    "res/samples",
    "res/throbber",
    "shlibsign*",
    "certutil*",
    "pk12util*",
    "BadCertAndPinningServer*",
    "DelegatedCredentialsServer*",
    "EncryptedClientHelloServer*",
    "FaultyServer*",
    "OCSPStaplingServer*",
    "SanctionsTestServer*",
    "GenerateOCSPResponse*",
    "chrome/chrome.rdf",
    "chrome/app-chrome.manifest",
    "chrome/overlayinfo",
    "components/compreg.dat",
    "components/xpti.dat",
    "content_unit_tests",
    "necko_unit_tests",
    "*.dSYM",
)


def no_pkg_files(*, has_manifest: bool, dmd: bool) -> tuple:
    files = NO_PKG_FILES
    if not has_manifest:
        files += ("ssltunnel*",)
    if dmd:
        files += ("SmokeDMD",)
    return files


def quote_defines(defines: Iterable[str]) -> str:
    return " ".join(shlex.quote(d) for d in defines)


def package_basename(
    *,
    appname: str,
    version: str,
    ab_cd: str,
    platform: str,
    simple_name: Optional[str] = None,
) -> str:
    if simple_name:
        return simple_name
    return f"{appname}-{version}.{ab_cd}.{platform}"


def langpack_basename(
    *,
    appname: str,
    version: str,
    ab_cd: str,
    simple_name: Optional[str] = None,
) -> str:
    if simple_name:
        return f"{simple_name}.langpack"
    return f"{appname}-{version}.{ab_cd}.langpack"


def jsshell_name(*, platform: str, simple_name: Optional[str] = None) -> str:
    if simple_name:
        return f"{simple_name}.jsshell.zip"
    return f"jsshell-{platform}.zip"


class PackagePaths:
    def __init__(
        self,
        *,
        substs: Mapping[str, str],
        dist_dir: str,
        ab_cd: str = "en-US",
        pkg_dir: Optional[str] = None,
        pkg_path: str = "",
        simple_name: Optional[str] = None,
        langpack_dir: Optional[str] = None,
        langpack_name: Optional[str] = None,
    ):
        simple_name = simple_name or substs.get("MOZ_SIMPLE_PACKAGE_NAME")
        if langpack_dir is None:
            langpack_dir = "" if simple_name else substs.get("PKG_LANGPACK_PATH", "")
        basename = package_basename(
            appname=substs["MOZ_PKG_APPNAME"],
            version=substs["MOZ_PKG_VERSION"],
            ab_cd=ab_cd,
            platform=substs["MOZ_PKG_PLATFORM"],
            simple_name=simple_name,
        )
        installer_basename = f"{basename}.installer"
        pkg_output_dir = mozpath.join(dist_dir, pkg_path)
        darwin = substs.get("OS_ARCH") == "Darwin"

        self.dist_dir = dist_dir
        self.pkg_output_dir = pkg_output_dir
        self.pkg_dir = pkg_dir or substs["MOZ_PKG_DIR_DEFAULT"]
        self.staged = mozpath.join(dist_dir, self.pkg_dir)
        self.basename = basename
        self.package = mozpath.join(pkg_path, f"{basename}{substs['PKG_SUFFIX']}")
        self.package_file = mozpath.join(dist_dir, self.package)
        self.package_name_file = mozpath.join(dist_dir, "package_name.txt")
        self.installer_package = (
            mozpath.join(pkg_output_dir, f"{installer_basename}.exe")
            if substs.get("OS_TARGET") == "WINNT"
            else None
        )
        self.installer_basename = installer_basename
        self.stub_installer_basename = f"{basename}.installer-stub"
        self.stub_installer_package = mozpath.join(
            pkg_output_dir, f"{self.stub_installer_basename}.exe"
        )
        self.checksums_file = mozpath.join(pkg_output_dir, f"{basename}.checksums")
        langpack_name = langpack_name or langpack_basename(
            appname=substs["MOZ_PKG_APPNAME"],
            version=substs["MOZ_PKG_VERSION"],
            ab_cd=ab_cd,
            simple_name=simple_name,
        )
        self.langpack = mozpath.join(langpack_dir, f"{langpack_name}.xpi")
        self.langpack_file = mozpath.join(dist_dir, self.langpack)
        self.langpack_stage = mozpath.join(dist_dir, "xpi-stage", f"locale-{ab_cd}")
        self.generated_source_file_package = f"{basename}.generated-files.tar.gz"
        self.rust_artifact_hashes_file = f"{basename}.rust-artifacts.txt"
        self.test_packages_file = mozpath.join(
            pkg_output_dir, f"{basename}.test_packages.json"
        )
        self.symbol_archive_basename = f"{basename}.crashreporter-symbols"
        self.symbol_full_archive_basename = f"{basename}.crashreporter-symbols-full"
        self.symbol_gtest_archive_basename = f"{basename}.crashreporter-symbols-gtest"
        self.symbol_gtest_full_archive_basename = (
            f"{basename}.crashreporter-symbols-gtest-full"
        )
        self.code_coverage_archive_basename = f"{basename}.code-coverage-gcno"
        self.mozsearch_archive_basename = f"{basename}.mozsearch-index"
        self.mozsearch_includemap_basename = f"{basename}.mozsearch-distinclude"
        self.mozsearch_scip_index_basename = f"{basename}.mozsearch-scip-index"
        self.mozsearch_java_index_basename = f"{basename}.mozsearch-java-index"
        self.mozharness_package = "mozharness.zip"
        self.libmegazord_artifacts_archive_basename = (
            f"{basename}.libmegazord_so_artifacts"
        )
        self.xpt_artifacts_archive_basename = f"{basename}.xpt_artifacts"
        self.update_framework_artifacts_archive_basename = (
            f"{basename}.update_framework_artifacts" if darwin else None
        )
        self.sourcestamp_file = mozpath.join(pkg_output_dir, f"{basename}.txt")
        self.buildinfo_file = mozpath.join(pkg_output_dir, f"{basename}.json")
        self.buildhub_json = mozpath.join(pkg_output_dir, "buildhub.json")
        self.buildid_info_txt_file = mozpath.join(
            pkg_output_dir, f"{basename}_info.txt"
        )
        self.mozinfo_file = mozpath.join(pkg_output_dir, f"{basename}.mozinfo.json")
        self.jsshell = mozpath.join(dist_dir, substs["JSSHELL_NAME"])


def configured_package_paths(
    *,
    substs: Mapping[str, str],
    topobjdir: str,
    ab_cd: Optional[str] = None,
    environ: Optional[Mapping[str, str]] = None,
) -> PackagePaths:
    environ = environ or {}
    return PackagePaths(
        substs=substs,
        dist_dir=mozpath.join(topobjdir, "dist"),
        ab_cd=ab_cd or substs.get("MOZ_UI_LOCALE", "en-US"),
        pkg_dir=environ.get("MOZ_PKG_DIR") or None,
        simple_name=environ.get("MOZ_SIMPLE_PACKAGE_NAME") or None,
        langpack_dir=environ.get("PKG_LANGPACK_PATH"),
        langpack_name=environ.get("PKG_LANGPACK_BASENAME"),
    )


def symbols_archive_name(paths: PackagePaths, archive: str) -> str:
    return {
        "full": f"{paths.symbol_full_archive_basename}.tar.zst",
        "gtest-full": f"{paths.symbol_gtest_full_archive_basename}.tar.zst",
        "zip": f"{paths.symbol_archive_basename}.zip",
        "gtest-zip": f"{paths.symbol_gtest_archive_basename}.zip",
    }[archive]


def test_archive_name(basename: str, name: str) -> str:
    return f"{basename}.{name}.tests.tar.zst"


# Where the test packages are staged and the jsreftest manifests are generated.
TEST_STAGE_DIR = "dist/test-stage"
JSREFTEST_MANIFESTS_DIR = "js/src/tests/jsreftest-manifests"

UPLOAD_DIR = "dist/upload"
# The checksums of the files each target uploaded.
UPLOAD_RECORDS = "upload-records"


def upload_destination(file: str, upload_path: str = UPLOAD_DIR) -> str:
    """Where an upload puts ``file``, which is relative to the object
    directory: at its path below ``dist``, or at the top of the upload
    directory for a file from elsewhere."""
    if mozpath.basedir(file, ["dist"]):
        return mozpath.join(upload_path, mozpath.relpath(file, "dist"))
    return mozpath.join(upload_path, mozpath.basename(file))


def files_to_upload(
    *,
    substs: Mapping[str, str],
    paths: PackagePaths,
    topsrcdir: str,
    topobjdir: str,
    ab_cd: str = "en-US",
    extra_files: Sequence[str] = (),
) -> list[str]:
    dist = paths.dist_dir
    out = paths.pkg_output_dir
    app = substs["MOZ_BUILD_APP"]
    installer_objdir = mozpath.join(topobjdir, app, "installer", "windows")
    android = app == "mobile/android"

    candidates = [
        mozpath.join(dist, paths.package),
        paths.installer_package,
        mozpath.join(dist, paths.langpack),
        mozpath.join(out, paths.mozharness_package),
        mozpath.join(out, symbols_archive_name(paths, "zip")),
        mozpath.join(out, symbols_archive_name(paths, "gtest-zip")),
        mozpath.join(out, paths.generated_source_file_package),
        mozpath.join(out, paths.rust_artifact_hashes_file),
        paths.sourcestamp_file,
        paths.buildinfo_file,
        paths.buildhub_json,
        paths.buildid_info_txt_file,
        paths.mozinfo_file,
        paths.test_packages_file,
        paths.jsshell,
        mozpath.join(out, symbols_archive_name(paths, "full")),
        mozpath.join(out, symbols_archive_name(paths, "gtest-full")),
        mozpath.join(installer_objdir, "instgen", "setup.exe"),
        mozpath.join(installer_objdir, "instgen", "setup-stub.exe"),
        mozpath.join(topsrcdir, "toolchains.json"),
        mozpath.join(topobjdir, "sbom.json"),
        mozpath.join(topobjdir, "sbom-build-tooling.json"),
        mozpath.join(topobjdir, "config.status"),
        mozpath.join(topobjdir, "licenses.json"),
    ]

    candidates += [mozpath.join(dist, extra) for extra in extra_files]

    if ab_cd in ("", "en-US"):
        suffix = ".exe" if substs.get("OS_TARGET") == "WINNT" else ""
        candidates += [
            mozpath.join(dist, "host", "bin", f"mar{suffix}"),
            mozpath.join(dist, "host", "bin", f"mbsdiff{suffix}"),
        ]
    else:
        candidates += [
            mozpath.join(installer_objdir, "l10ngen", ab_cd, "setup.exe"),
            mozpath.join(installer_objdir, "l10ngen", ab_cd, "setup-stub.exe"),
        ]

    if substs.get("MOZ_CODE_COVERAGE"):
        candidates += [
            mozpath.join(out, f"{paths.code_coverage_archive_basename}.zip"),
            mozpath.join(topobjdir, "chrome-map.json"),
        ]

    if substs.get("ENABLE_MOZSEARCH_PLUGIN"):
        candidates += [
            mozpath.join(topobjdir, "chrome-map.json"),
            mozpath.join(out, f"{paths.mozsearch_archive_basename}.zip"),
            mozpath.join(out, f"{paths.mozsearch_scip_index_basename}.zip"),
            mozpath.join(out, f"{paths.mozsearch_includemap_basename}.map"),
        ]
        if android:
            candidates.append(
                mozpath.join(out, f"{paths.mozsearch_java_index_basename}.zip")
            )

    if substs.get("MOZ_STUB_INSTALLER"):
        candidates.append(mozpath.join(out, f"{paths.stub_installer_basename}.exe"))

    if substs.get("MOZ_APPSERVICES_IN_TREE"):
        candidates.append(
            mozpath.join(out, f"{paths.libmegazord_artifacts_archive_basename}.zip")
        )

    candidates.append(mozpath.join(out, f"{paths.xpt_artifacts_archive_basename}.zip"))

    if paths.update_framework_artifacts_archive_basename:
        candidates.append(
            mozpath.join(
                out, f"{paths.update_framework_artifacts_archive_basename}.zip"
            )
        )

    return [f for f in dict.fromkeys(candidates) if f and os.path.exists(f)]


def lproj_root(*, ab_cd: str, cocoa: bool) -> str:
    if cocoa and ab_cd == "zh-TW":
        return ab_cd.replace("-", "_")
    return ab_cd.split("-", maxsplit=1)[0]


def _bare_define(token: str) -> str:
    if not token.startswith("-D"):
        raise ValueError(f"expected a -D define, got {token}")
    return token[2:]


def package_defines(*, substs: Mapping[str, str], ab_cd: str = "en-US") -> list[str]:
    cocoa = substs.get("MOZ_WIDGET_TOOLKIT") == "cocoa"
    tokens = shlex.split(substs.get("PACKAGE_MANIFEST_DEFINES", ""))
    tokens += shlex.split(substs.get("PACKAGE_TOOLKIT_DEFINES", ""))
    tokens.append(f"-DLPROJ_ROOT={lproj_root(ab_cd=ab_cd, cocoa=cocoa)}")
    # ACDEFINES stores dollar signs doubled. Restore them before preprocessing.
    tokens += shlex.split(substs.get("ACDEFINES", "").replace("$$", "$"))
    tokens.append(f"-DAB_CD={ab_cd}")
    return [_bare_define(token) for token in tokens]


def rewrite_sanitizer_dylib(substs: Mapping[str, str]) -> bool:
    """Whether the staged application needs the paths of the sanitizer
    libraries rewritten."""
    return bool(
        substs.get("MOZ_WIDGET_TOOLKIT") == "cocoa"
        and substs.get("OS_ARCH") == "Darwin"
        and any(substs.get(name) for name in ("MOZ_ASAN", "LIBFUZZER", "MOZ_UBSAN"))
    )


def _objdir(relative: str) -> RootedPath:
    return RootedPath("topobjdir", relative)


def upload_action(name: str, files: Sequence[str]) -> Action:
    """The action that puts the ``files`` the target ``name`` writes into the
    upload directory."""
    record = f"{UPLOAD_RECORDS}/{name}.json"
    arguments = ("--upload-path", UPLOAD_DIR, "--record", record, *files)
    return Action(
        relobjdir="",
        id=f"upload-{name}",
        description=f"upload-{name}",
        steps=(
            Step(
                module="mozbuild.action.package_upload_file",
                args=tuple(Arg(text=argument) for argument in arguments),
            ),
        ),
        inputs=tuple(_objdir(file) for file in files),
        outputs=(
            # A target does not write every file it can write in every build.
            *(
                Output(_objdir(upload_destination(file)), optional=True)
                for file in files
            ),
            Output(_objdir(record)),
        ),
        manual=True,
        force=True,
        category="upload",
    )


def _target(
    name: str,
    module: str,
    arguments: Sequence[str] = (),
    *,
    inputs: Sequence[str] = (),
    outputs: Sequence[str] = (),
    uploads: Sequence[str] = (),
) -> tuple[Action, ...]:
    """The action of the target ``name`` and, with ``uploads``, the action that
    uploads them. Paths are relative to the top object directory, where the
    module runs. An output ending in ``/`` is a directory only this target fills."""
    action = Action(
        relobjdir="",
        id=name,
        description=name,
        steps=(
            Step(
                module=f"mozbuild.action.{module}",
                args=tuple(Arg(text=argument) for argument in arguments),
            ),
        ),
        inputs=tuple(_objdir(p) for p in inputs),
        outputs=tuple(
            Output(_objdir(p.rstrip("/")), directory=p.endswith("/")) for p in outputs
        ),
        # Only the inputs in the object directory are declared.
        input_discovery="untracked",
        manual=True,
        force=True,
    )
    return (action, *((upload_action(name, uploads),) if uploads else ()))


def _configured_paths(substs: Mapping[str, str], ab_cd: Optional[str] = None):
    return PackagePaths(
        substs=substs,
        dist_dir="dist",
        ab_cd=ab_cd or substs.get("MOZ_UI_LOCALE", "en-US"),
    )


def symbols_archive_actions(substs: Mapping[str, str]) -> tuple[Action, ...]:
    """The actions that write the crash reporter symbols archives."""
    full = substs.get("MOZ_ENABLE_FULL_SYMBOLS")
    if not (substs.get("MOZ_CRASHREPORTER") or full):
        return ()
    paths = _configured_paths(substs)
    archives = [
        ("zip", "crashreporter-symbols", ()),
        ("gtest-zip", "crashreporter-symbols-gtest", ()),
    ]
    if full:
        archives += [
            ("full", "crashreporter-symbols", ("--full-archive",)),
            (
                "gtest-full",
                "crashreporter-symbols-gtest",
                ("--full-archive", "--test-only"),
            ),
        ]
    actions = ()
    for name, directory, flags in archives:
        archive = mozpath.join(paths.pkg_output_dir, symbols_archive_name(paths, name))
        symbols = mozpath.join(paths.dist_dir, directory)
        actions += _target(
            f"symbols-{name}",
            "symbols_archive",
            (archive, symbols, *flags),
            inputs=[symbols],
            outputs=[archive],
            uploads=[archive],
        )
    return actions


def upload_symbols_actions(substs: Mapping[str, str]) -> tuple[Action, ...]:
    """The action that uploads the full crash reporter symbols archive."""
    if not substs.get("MOZ_ENABLE_FULL_SYMBOLS"):
        return ()
    paths = _configured_paths(substs)
    archive = mozpath.join(paths.pkg_output_dir, symbols_archive_name(paths, "full"))
    return _target("uploadsymbols-full", "upload_symbols", (archive,), inputs=[archive])


def test_archive_inputs(substs: Mapping[str, str], name: str) -> list[str]:
    """What the test archive ``name`` reads in the object directory, as its
    entries in ``archive_files`` name it. An entry with a wildcard stands for
    the directory the wildcard is in."""
    from mozbuild.test_archive_files import archive_files

    inputs = {}
    for entry in archive_files("topsrcdir", "topobjdir", substs)[name]:
        if not mozpath.basedir(entry["source"], ["topobjdir"]):
            continue
        base = mozpath.join(
            mozpath.relpath(entry["source"], "topobjdir"), entry.get("base", "")
        )
        patterns = [*entry.get("patterns", ())]
        if "pattern" in entry:
            patterns.append(entry["pattern"])
        for pattern in patterns:
            path = mozpath.join(base, pattern)
            while "*" in path:
                path = mozpath.dirname(path)
            inputs[mozpath.normpath(path)] = None
    if name == "common":
        # The common archive also takes the generated harness files, which
        # can be anywhere in `_tests`.
        inputs["_tests"] = None
    return [
        path
        for path in inputs
        if not any(other != path and mozpath.basedir(path, [other]) for other in inputs)
    ]


def test_package_actions(substs: Mapping[str, str]) -> tuple[Action, ...]:
    """The actions that stage the test packages and write the test archives."""
    if not (substs.get("ENABLE_TESTS") and substs.get("MOZ_WIDGET_TOOLKIT")):
        return ()
    archives = substs.get("TEST_PKGS_TARZST", [])
    paths = _configured_paths(substs)
    stage = f"{TEST_STAGE_DIR}/"
    jsreftest_manifests = JSREFTEST_MANIFESTS_DIR

    actions = _target(
        "package-tests-stage",
        "package_tests_stage",
        (f"{stage}common",),
        inputs=["dist/xpi-stage/specialpowers@mozilla.org.xpi"],
        outputs=[f"{stage}common/"],
    )
    if substs.get("COMPILE_ENVIRONMENT") and "cppunittest" in archives:
        actions += _target(
            "package-tests-stage-cppunittests",
            "package_tests_stage_cppunittests",
            (f"{stage}cppunittest",),
            inputs=[
                "dist/cppunittests",
                f"dist/bin/jsapi-tests{substs.get('BIN_SUFFIX', '')}",
            ],
            outputs=[f"{stage}cppunittest/"],
        )
    if "gtest" in archives:
        actions += _target(
            "package-tests-stage-gtest",
            "package_tests_stage_gtest",
            (f"{stage}gtest",),
            inputs=[
                "_tests/gtest",
                "dist/bin/dependentlibs.list",
                "dist/bin/dependentlibs.list.gtest",
                "dist/bin/gtest",
                "mozinfo.json",
            ],
            outputs=[f"{stage}gtest/"],
        )
    actions += _target(
        "package-tests-manifest",
        "package_tests_manifest",
        (paths.basename, paths.test_packages_file),
        outputs=[paths.test_packages_file],
        uploads=[paths.test_packages_file],
    )
    if "jsreftest" in archives:
        actions += _target(
            "package-tests-jsreftest-manifests",
            "package_tests_jsreftest_manifests",
            (jsreftest_manifests,),
            outputs=[f"{jsreftest_manifests}/"],
        )
    if "web-platform" in archives:
        actions += _target(
            "package-tests-wpt-manifest",
            "download_wpt_manifest",
            outputs=[
                "_tests/web-platform/meta/MANIFEST.json",
                "_tests/web-platform/mozilla/meta/MANIFEST.json",
            ],
        )
    for name in archives:
        archive = mozpath.join(
            paths.pkg_output_dir, test_archive_name(paths.basename, name)
        )
        actions += _target(
            f"package-tests-archive-{name}",
            "test_archive",
            (name, archive),
            inputs=test_archive_inputs(substs, name),
            outputs=[archive],
            uploads=[archive],
        )
    return actions


def generated_sources_actions(substs: Mapping[str, str]) -> tuple[Action, ...]:
    """The actions that archive the generated sources and list the hashes of
    the Rust intermediate artifacts."""
    paths = _configured_paths(substs)
    rust_profile = get_rust_build_kind(substs)
    rust_target = substs.get("RUST_TARGET")
    archive = mozpath.join(paths.pkg_output_dir, paths.generated_source_file_package)
    # What `get_generated_sources` reads. The backend writes the list of the
    # generated sources, and the build writes the sources.
    inputs = ["generated-sources.json", "ipc/ipdl/_ipdlheaders"]
    if rust_target:
        inputs.append(f"{rust_target}/{rust_profile}/build")
    if substs.get("MOZ_WIDGET_TOOLKIT") == "android":
        inputs.append(
            "gradle/build/mobile/android/geckoview/generated/aidl_source_output_dir"
        )
    actions = _target(
        "generated-sources-archive",
        "package_generated_sources",
        (archive,),
        inputs=inputs,
        outputs=[archive],
        uploads=[archive],
    )
    if substs.get("MOZ_RUST_ARTIFACT_HASHES") and rust_target:
        hashes = mozpath.join(paths.pkg_output_dir, paths.rust_artifact_hashes_file)
        actions += _target(
            "rust-artifact-hashes",
            "rust_artifact_hashes",
            (hashes,),
            inputs=[f"{rust_profile}/deps", f"{rust_target}/{rust_profile}/deps"],
            outputs=[hashes],
            uploads=[hashes],
        )
    return actions


def locale_manifest_file(substs: Mapping[str, str]) -> str:
    """The locale manifest the staging writes, relative to the object
    directory."""
    return f"{substs['MOZ_BUILD_APP']}/installer/locale-manifest.in"


def installer_config_dir(substs: Mapping[str, str], name: str = "instgen") -> str:
    """Where the Windows setup programs are built, relative to the object
    directory."""
    return f"{substs['MOZ_BUILD_APP']}/installer/windows/{name}"


def nsis_stage_stamp(substs: Mapping[str, str]) -> str:
    """The stamp of the staged NSIS files, relative to the object directory."""
    return f"{substs['MOZ_BUILD_APP']}/installer/windows/nsis-stage.stamp"


class Installer(NamedTuple):
    nsi: str
    setupexe: str
    tag: str
    output: str
    package: Optional[str]
    package_name: Optional[str]


def windows_installers(
    substs: Mapping[str, str], paths: PackagePaths
) -> list[Installer]:
    """The Windows installers of the configuration."""
    installers = [
        Installer(
            nsi="installer.nsi",
            setupexe="setup.exe",
            tag="app.tag",
            output=paths.installer_package,
            package=paths.package_file,
            package_name=paths.pkg_dir,
        )
    ]
    if substs.get("MOZ_STUB_INSTALLER"):
        installers.append(
            Installer(
                nsi="stub.nsi",
                setupexe="setup-stub.exe",
                tag="stub.tag",
                output=paths.stub_installer_package,
                package=None,
                package_name=None,
            )
        )
    return installers


def package_actions(
    substs: Mapping[str, str], ab_cd: Optional[str] = None
) -> tuple[Action, ...]:
    """The actions that package the application for ``ab_cd``, each after the
    actions it reads."""
    ab_cd = ab_cd or substs.get("MOZ_UI_LOCALE", "en-US")
    paths = _configured_paths(substs, ab_cd)
    locale = f"--ab-cd={ab_cd}"
    out = paths.pkg_output_dir
    staged = paths.staged
    package = paths.package_file
    apk = substs.get("MOZ_PKG_FORMAT") == "APK"
    automation = substs.get("MOZ_AUTOMATION")
    built = substs.get("MOZ_ARTIFACT_BUILDS") or substs.get("COMPILE_ENVIRONMENT")

    def zip_archive(name, source, basename, pattern):
        # The zip action takes the archive relative to the directory it reads.
        output = mozpath.join(out, f"{basename}.zip")
        return _target(
            name,
            "zip",
            (
                "--error-if-empty",
                "-C",
                source,
                mozpath.relpath(output, source),
                pattern,
            ),
            inputs=[source],
            outputs=[output],
            uploads=[output],
        )

    # A macOS build with a package manifest is staged from its application
    # bundle.
    bundle = substs.get("MOZ_PKG_MANIFEST") and substs.get("MOZ_MACBUNDLE_NAME")
    actions = _target(
        "stage-package",
        "package_configured_stage",
        (locale,),
        inputs=[mozpath.join(paths.dist_dir, bundle) if bundle else "dist/bin"],
        outputs=[f"{staged}/", locale_manifest_file(substs)],
    )
    # What only automation runs is not part of `package` in other builds.
    if automation:
        actions += _target("package-dupes", "package_dupes", (locale,), inputs=[staged])

    headers = ["buildid.h"]
    if substs.get("MOZ_INCLUDE_SOURCE_INFO"):
        headers.append("source-repo.h")
    actions += _target(
        "package-sourcestamp",
        "make_sourcestamp_file",
        (
            "--output",
            paths.sourcestamp_file,
            "--buildid-header",
            "buildid.h",
            *(("--source-repo-header", "source-repo.h") if len(headers) > 1 else ()),
        ),
        inputs=headers,
        outputs=[paths.sourcestamp_file],
        uploads=[paths.sourcestamp_file],
    )
    if substs.get("MOZ_CODE_COVERAGE") or substs.get("ENABLE_MOZSEARCH_PLUGIN"):
        # The analysis archives are written from files all over the object
        # directory, so only the staged application is declared.
        actions += _target(
            "package-analysis-archives",
            "package_analysis_archives",
            (locale,),
            inputs=[staged],
        )
    actions += _target(
        "package-archive",
        "package_archive",
        (locale,),
        inputs=[staged],
        outputs=[*(() if apk else (package,)), paths.package_name_file],
        uploads=[] if apk else [package],
    )
    if substs.get("OS_ARCH") == "WINNT" and substs.get("MOZ_PKG_FORMAT") == "ZIP":
        config_dir = installer_config_dir(substs)
        installers = windows_installers(substs, paths)
        installer_inputs = [nsis_stage_stamp(substs), "buildid.h"]
        installer_outputs = [f"{config_dir}/{i.setupexe}" for i in installers]
        # In automation, a later task makes the installers from the package.
        if not automation:
            installer_inputs.append(package)
            installer_outputs += [i.output for i in installers]
        actions += _target(
            "package-installer",
            "package_installer",
            (locale,),
            inputs=installer_inputs,
            outputs=installer_outputs,
            uploads=installer_outputs,
        )
    if automation:
        info_files = [
            paths.buildinfo_file,
            paths.buildhub_json,
            paths.buildid_info_txt_file,
            paths.mozinfo_file,
        ]
        actions += _target(
            "package-info",
            "package_info",
            (locale,),
            inputs=[package, "mozinfo.json"],
            outputs=info_files,
            uploads=info_files,
        )
        mozharness = mozpath.join(out, paths.mozharness_package)
        actions += _target(
            "package-mozharness",
            "test_archive",
            ("mozharness", mozharness),
            outputs=[mozharness],
            uploads=[mozharness],
        )
    if substs.get("MOZ_PACKAGE_JSSHELL"):
        actions += _target(
            "package-jsshell",
            "zip",
            (
                "-C",
                "dist/bin",
                "--strip",
                mozpath.relpath(paths.jsshell, "dist/bin"),
                "--files-from",
                "jsshell-archive.list",
            ),
            inputs=["dist/bin", "jsshell-archive.list"],
            outputs=[paths.jsshell],
            uploads=[paths.jsshell],
        )
    if built:
        actions += zip_archive(
            "package-xpt",
            (
                "dist/xpt_artifacts"
                if substs.get("MOZ_ARTIFACT_BUILDS")
                else "config/makefiles/xpidl"
            ),
            paths.xpt_artifacts_archive_basename,
            "*.xpt",
        )
    if (
        built
        and substs.get("MOZ_WIDGET_TOOLKIT") == "cocoa"
        and substs.get("OS_ARCH") == "Darwin"
    ):
        actions += zip_archive(
            "package-update-framework",
            "dist/update_framework_artifacts",
            paths.update_framework_artifacts_archive_basename,
            "*.framework",
        )
    if substs.get("MOZ_APPSERVICES_IN_TREE") and substs.get(
        "MOZ_LIBMEGAZORD_ARTIFACTS"
    ):
        libmegazord = mozpath.join(
            out, f"{paths.libmegazord_artifacts_archive_basename}.zip"
        )
        actions += _target(
            "package-libmegazord",
            "package_libmegazord_artifacts",
            ("--dist-bin", "dist/bin", libmegazord),
            inputs=["dist/bin"],
            outputs=[libmegazord],
            uploads=[libmegazord],
        )
    # Builds using the hybrid FasterMake/RecursiveMake backend will
    # fail to produce a langpack. See bug 1255096.
    if substs.get(
        "MOZ_PKG_LANGPACK_LOCALES_DIR"
    ) and "FasterMake+RecursiveMake" not in substs.get("BUILD_BACKENDS", []):
        actions += _target(
            "package-langpack",
            "package_configured_langpack",
            (locale,),
            inputs=["l10n-manifest.json"],
            outputs=[paths.langpack_file, f"{paths.langpack_stage}/"],
            uploads=[paths.langpack_file],
        )
    return actions


@dataclass
class PackageOptions:
    """The configuration and environment of one packaging run, with the locale
    being packaged and the paths every packaging step derives from them."""

    substs: Mapping[str, str]
    topsrcdir: str
    topobjdir: str
    environ: Mapping[str, str] = field(default_factory=dict)
    ab_cd: Optional[str] = None
    dist: str = field(init=False)
    paths: PackagePaths = field(init=False)
    staged: str = field(init=False)
    android: bool = field(init=False)
    automation: bool = field(init=False)

    def __post_init__(self) -> None:
        self.ab_cd = self.ab_cd or self.substs.get("MOZ_UI_LOCALE", "en-US")
        self.dist = mozpath.join(self.topobjdir, "dist")
        self.paths = configured_package_paths(
            substs=self.substs,
            topobjdir=self.topobjdir,
            ab_cd=self.ab_cd,
            environ=self.environ,
        )
        self.staged = self.paths.staged
        self.android = self.substs["MOZ_BUILD_APP"] == "mobile/android"
        self.automation = bool(self.substs.get("MOZ_AUTOMATION"))


def package_parser(description: str) -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=description, allow_abbrev=False)
    parser.add_argument(
        "--ab-cd", help="The locale being packaged. Defaults to MOZ_UI_LOCALE."
    )
    return parser


def configured_package(ab_cd: Optional[str] = None) -> PackageOptions:
    """The options the build configuration and the environment select for a
    packaging step."""
    import buildconfig

    return PackageOptions(
        substs=buildconfig.substs,
        topsrcdir=buildconfig.topsrcdir,
        topobjdir=buildconfig.topobjdir,
        environ=os.environ,
        ab_cd=ab_cd,
    )


def all_locales(locales: Iterable[str]) -> list[str]:
    locales = list(locales)
    if "en-US" not in locales:
        locales.append("en-US")
    return locales


def multilocale_content(locales: Iterable[str]) -> str:
    return ",".join(all_locales(locales)) + "\n"


def echo_command(argv: Sequence[str]) -> None:
    if os.environ.get("BUILD_VERBOSE_LOG"):
        print(shell_quote(*argv), flush=True)
