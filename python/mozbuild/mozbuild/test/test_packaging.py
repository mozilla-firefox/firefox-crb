# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import mozunit
import pytest

from mozbuild import packaging
from mozbuild.packaging import (
    NO_PKG_FILES,
    PackageOptions,
    PackagePaths,
    all_locales,
    configured_package_paths,
    echo_command,
    generated_sources_actions,
    jsshell_name,
    langpack_basename,
    multilocale_content,
    no_pkg_files,
    package_actions,
    package_basename,
    quote_defines,
    rewrite_sanitizer_dylib,
    symbols_archive_actions,
    upload_destination,
    upload_symbols_actions,
)

_SUBSTS = {
    "MOZ_PKG_APPNAME": "firefox",
    "MOZ_PKG_VERSION": "156.0a1",
    "MOZ_PKG_PLATFORM": "win64",
    "PKG_SUFFIX": ".zip",
    "MOZ_PKG_DIR_DEFAULT": "firefox",
    "JSSHELL_NAME": "jsshell-win64.zip",
    "OS_ARCH": "WINNT",
    "OS_TARGET": "WINNT",
}


def test_configured_package_paths_environ():
    paths = configured_package_paths(
        substs=_SUBSTS,
        topobjdir="/obj",
        ab_cd="de",
        environ={"MOZ_SIMPLE_PACKAGE_NAME": "target", "MOZ_PKG_DIR": "pkg"},
    )
    assert (paths.package, paths.pkg_dir) == ("target.zip", "pkg")


def test_configured_package_paths_defaults():
    paths = configured_package_paths(
        substs={**_SUBSTS, "MOZ_UI_LOCALE": "fr"}, topobjdir="/obj"
    )
    assert (paths.package, paths.pkg_dir) == ("firefox-156.0a1.fr.win64.zip", "firefox")


def _package_options(substs=None, **kwargs):
    return PackageOptions(
        substs={**_SUBSTS, "MOZ_BUILD_APP": "browser", **(substs or {})},
        topsrcdir="/src",
        topobjdir="/obj",
        **kwargs,
    )


def test_package_options():
    package = _package_options()

    assert (package.ab_cd, package.dist, package.staged) == (
        "en-US",
        "/obj/dist",
        "/obj/dist/firefox",
    )
    assert package.paths.package == "firefox-156.0a1.en-US.win64.zip"
    assert (package.android, package.automation) == (False, False)


def test_package_options_locale():
    package = _package_options({"MOZ_UI_LOCALE": "de"})
    assert package.paths.basename == "firefox-156.0a1.de.win64"

    package = _package_options({"MOZ_UI_LOCALE": "de"}, ab_cd="multi")
    assert (package.ab_cd, package.paths.basename) == (
        "multi",
        "firefox-156.0a1.multi.win64",
    )


def test_package_options_environ():
    package = _package_options(
        environ={"MOZ_SIMPLE_PACKAGE_NAME": "target", "MOZ_PKG_DIR": "pkg"}
    )

    assert (package.paths.package, package.staged) == ("target.zip", "/obj/dist/pkg")


def test_package_options_environ_empty():
    package = _package_options(
        {"MOZ_SIMPLE_PACKAGE_NAME": "configured"},
        environ={"MOZ_SIMPLE_PACKAGE_NAME": "", "MOZ_PKG_DIR": ""},
    )

    assert (package.paths.package, package.staged) == (
        "configured.zip",
        "/obj/dist/firefox",
    )


def test_package_options_android():
    assert _package_options({"MOZ_BUILD_APP": "mobile/android"}).android


def test_no_pkg_files_with_manifest():
    files = no_pkg_files(has_manifest=True, dmd=False)
    assert files == NO_PKG_FILES
    assert "ssltunnel*" not in files
    assert "SmokeDMD" not in files


def test_no_pkg_files_without_manifest_excludes_ssltunnel():
    files = no_pkg_files(has_manifest=False, dmd=False)
    assert files[: len(NO_PKG_FILES)] == NO_PKG_FILES
    assert files[len(NO_PKG_FILES) :] == ("ssltunnel*",)


def test_no_pkg_files_with_dmd():
    files = no_pkg_files(has_manifest=True, dmd=True)
    assert files[len(NO_PKG_FILES) :] == ("SmokeDMD",)


def test_no_pkg_files_both():
    files = no_pkg_files(has_manifest=False, dmd=True)
    assert files[len(NO_PKG_FILES) :] == ("ssltunnel*", "SmokeDMD")


def test_no_pkg_files_does_not_mutate_the_shared_tuple():
    no_pkg_files(has_manifest=False, dmd=True)
    assert "ssltunnel*" not in NO_PKG_FILES
    assert "SmokeDMD" not in NO_PKG_FILES


def test_quote_defines_preserves_order():
    assert quote_defines(["-DA=1", "-DB=2"]) == "-DA=1 -DB=2"


def test_quote_defines_leaves_plain_values_unquoted():
    assert quote_defines(["-DMOZ_APP_NAME=firefox"]) == "-DMOZ_APP_NAME=firefox"


def test_quote_defines_keeps_values_with_spaces_as_one_argument():
    import shlex

    quoted = quote_defines(["-DMOZ_APP_DISPLAYNAME=Firefox Nightly"])
    assert shlex.split(quoted) == ["-DMOZ_APP_DISPLAYNAME=Firefox Nightly"]


def test_quote_defines_empty_value():
    assert quote_defines(["-DJAREXT="]) == "-DJAREXT="


def test_quote_defines_empty_list():
    assert quote_defines([]) == ""


def test_package_basename():
    assert (
        package_basename(
            appname="firefox", version="145.0a1", ab_cd="en-US", platform="linux-x86_64"
        )
        == "firefox-145.0a1.en-US.linux-x86_64"
    )


def test_package_basename_locale():
    assert (
        package_basename(
            appname="firefox", version="145.0a1", ab_cd="de", platform="win64"
        )
        == "firefox-145.0a1.de.win64"
    )


def test_package_basename_simple_name_wins():
    assert (
        package_basename(
            appname="firefox",
            version="145.0a1",
            ab_cd="en-US",
            platform="win64",
            simple_name="target",
        )
        == "target"
    )


def test_langpack_basename():
    assert (
        langpack_basename(appname="firefox", version="145.0a1", ab_cd="de")
        == "firefox-145.0a1.de.langpack"
    )


def test_langpack_basename_simple_name():
    assert (
        langpack_basename(
            appname="firefox", version="145.0a1", ab_cd="de", simple_name="target"
        )
        == "target.langpack"
    )


def test_jsshell_name():
    assert jsshell_name(platform="linux-x86_64") == "jsshell-linux-x86_64.zip"


def test_jsshell_name_simple_name():
    assert jsshell_name(platform="win64", simple_name="target") == "target.jsshell.zip"


def test_upload_destination():
    assert upload_destination("dist/target.zip") == "dist/upload/target.zip"
    assert (
        upload_destination("dist/win64/xpi/target.langpack.xpi")
        == "dist/upload/win64/xpi/target.langpack.xpi"
    )
    assert (
        upload_destination("browser/installer/windows/instgen/setup.exe")
        == "dist/upload/setup.exe"
    )
    assert upload_destination("dist/target.zip", "/upload") == "/upload/target.zip"


_SIMPLE = {**_SUBSTS, "MOZ_SIMPLE_PACKAGE_NAME": "target"}


def _described(actions):
    """The module, arguments, inputs and outputs of each action. A directory
    output ends in `/` and an optional one in `?`."""
    return {
        action.id: (
            action.steps[0].module.rpartition(".")[2],
            [arg.text for arg in action.steps[0].args],
            [path.path for path in action.inputs],
            [
                f"{o.path.path}{'/' if o.directory else ''}{'?' if o.optional else ''}"
                for o in action.outputs
            ],
        )
        for action in actions
    }


def _upload(name, file):
    record = f"upload-records/{name}.json"
    return {
        f"upload-{name}": (
            "package_upload_file",
            ["--upload-path", "dist/upload", "--record", record, file],
            [file],
            [f"dist/upload/{file.rpartition('/')[2]}?", record],
        )
    }


def _symbols(name, archive, directory, *flags):
    archive = f"dist/target.{archive}"
    directory = f"dist/{directory}"
    return {
        f"symbols-{name}": (
            "symbols_archive",
            [archive, directory, *flags],
            [directory],
            [archive],
        ),
        **_upload(f"symbols-{name}", archive),
    }


def test_symbols_archive_actions():
    main, gtest = "crashreporter-symbols", "crashreporter-symbols-gtest"
    zips = {
        **_symbols("zip", f"{main}.zip", main),
        **_symbols("gtest-zip", f"{gtest}.zip", gtest),
    }
    full = {
        **_symbols("full", f"{main}-full.tar.zst", main, "--full-archive"),
        **_symbols(
            "gtest-full",
            f"{gtest}-full.tar.zst",
            gtest,
            "--full-archive",
            "--test-only",
        ),
    }
    for substs, expected in (
        ({}, {}),
        ({"MOZ_CRASHREPORTER": "1"}, zips),
        ({"MOZ_ENABLE_FULL_SYMBOLS": "1"}, {**zips, **full}),
    ):
        assert _described(symbols_archive_actions({**_SIMPLE, **substs})) == expected


def test_upload_symbols_actions():
    archive = "dist/target.crashreporter-symbols-full.tar.zst"
    upload = {"uploadsymbols-full": ("upload_symbols", [archive], [archive], [])}
    for substs, expected in (({}, {}), ({"MOZ_ENABLE_FULL_SYMBOLS": "1"}, upload)):
        assert _described(upload_symbols_actions({**_SIMPLE, **substs})) == expected


def test_generated_sources_actions():
    archive = "dist/target.generated-files.tar.gz"
    hashes = "dist/target.rust-artifacts.txt"
    rust = "x86_64-pc-windows-msvc"
    aidl = "gradle/build/mobile/android/geckoview/generated/aidl_source_output_dir"

    def archived(*inputs):
        return {
            "generated-sources-archive": (
                "package_generated_sources",
                [archive],
                ["generated-sources.json", "ipc/ipdl/_ipdlheaders", *inputs],
                [archive],
            ),
            **_upload("generated-sources-archive", archive),
        }

    hashed = {
        "rust-artifact-hashes": (
            "rust_artifact_hashes",
            [hashes],
            ["debug/deps", f"{rust}/debug/deps"],
            [hashes],
        ),
        **_upload("rust-artifact-hashes", hashes),
    }
    debug_rust = {"RUST_TARGET": rust, "MOZ_DEBUG_RUST": "1"}
    for substs, expected in (
        ({}, archived()),
        ({"MOZ_RUST_ARTIFACT_HASHES": "1"}, archived()),
        ({"RUST_TARGET": rust}, archived(f"{rust}/release/build")),
        (
            {**debug_rust, "MOZ_RUST_ARTIFACT_HASHES": "1"},
            {**archived(f"{rust}/debug/build"), **hashed},
        ),
        ({"MOZ_WIDGET_TOOLKIT": "android"}, archived(aidl)),
    ):
        assert _described(generated_sources_actions({**_SIMPLE, **substs})) == expected


def test_test_package_actions():
    stage = "dist/test-stage"
    manifest = "dist/target.test_packages.json"
    manifests = "js/src/tests/jsreftest-manifests"

    def stager(name, directory, *inputs):
        staged = f"{stage}/{directory}"
        return {name: (name.replace("-", "_"), [staged], [*inputs], [f"{staged}/"])}

    def archive(name, *inputs):
        file = f"dist/target.{name}.tests.tar.zst"
        target = f"package-tests-archive-{name}"
        return {
            target: ("test_archive", [name, file], [*inputs], [file]),
            **_upload(target, file),
        }

    common = {
        **stager(
            "package-tests-stage",
            "common",
            "dist/xpi-stage/specialpowers@mozilla.org.xpi",
        ),
        "package-tests-manifest": (
            "package_tests_manifest",
            ["target", manifest],
            [],
            [manifest],
        ),
        **_upload("package-tests-manifest", manifest),
        **archive("common", f"{stage}/common", "mozinfo.json", "dist/bin", "_tests"),
    }
    cppunittest = stager(
        "package-tests-stage-cppunittests",
        "cppunittest",
        "dist/cppunittests",
        "dist/bin/jsapi-tests.exe",
    )
    others = {
        **archive("cppunittest", f"{stage}/cppunittest", "mozinfo.json"),
        **stager(
            "package-tests-stage-gtest",
            "gtest",
            "_tests/gtest",
            "dist/bin/dependentlibs.list",
            "dist/bin/dependentlibs.list.gtest",
            "dist/bin/gtest",
            "mozinfo.json",
        ),
        **archive("gtest", f"{stage}/gtest"),
        "package-tests-jsreftest-manifests": (
            "package_tests_jsreftest_manifests",
            [manifests],
            [],
            [f"{manifests}/"],
        ),
        **archive("jsreftest", manifests),
        "package-tests-wpt-manifest": (
            "download_wpt_manifest",
            [],
            [],
            [
                "_tests/web-platform/meta/MANIFEST.json",
                "_tests/web-platform/mozilla/meta/MANIFEST.json",
            ],
        ),
        **archive("web-platform", "_tests/web-platform", "mozinfo.json"),
        **archive("talos"),
    }
    tests = {
        **_SIMPLE,
        "ENABLE_TESTS": "1",
        "MOZ_WIDGET_TOOLKIT": "windows",
        "MOZ_BUILD_APP": "browser",
        "BIN_SUFFIX": ".exe",
        "DLL_PREFIX": "",
        "DLL_SUFFIX": ".dll",
        "TEST_PKGS_TARZST": ["common"],
    }
    archives = ["common", "cppunittest", "gtest", "jsreftest", "web-platform", "talos"]
    every = {"TEST_PKGS_TARZST": archives}
    for substs, expected in (
        ({}, common),
        ({"ENABLE_TESTS": ""}, {}),
        ({"MOZ_WIDGET_TOOLKIT": ""}, {}),
        (every, {**common, **others}),
        ({**every, "COMPILE_ENVIRONMENT": "1"}, {**common, **cppunittest, **others}),
    ):
        actions = packaging.test_package_actions({**tests, **substs})
        assert _described(actions) == expected


def test_package_paths_locale():
    paths = PackagePaths(substs=_SUBSTS, dist_dir="/obj/dist", ab_cd="de")

    assert paths.basename == "firefox-156.0a1.de.win64"
    assert paths.package == "firefox-156.0a1.de.win64.zip"
    assert paths.pkg_dir == "firefox"


def test_package_paths_pkg_dir():
    paths = PackagePaths(
        substs=_SUBSTS, dist_dir="/obj/dist", pkg_dir="snap/source/usr/lib/firefox"
    )

    assert paths.pkg_dir == "snap/source/usr/lib/firefox"


def test_package_paths_metadata():
    paths = PackagePaths(substs=_SUBSTS, dist_dir="/obj/dist")

    assert paths.sourcestamp_file == "/obj/dist/firefox-156.0a1.en-US.win64.txt"
    assert paths.buildinfo_file == "/obj/dist/firefox-156.0a1.en-US.win64.json"
    assert paths.buildhub_json == "/obj/dist/buildhub.json"
    assert (
        paths.buildid_info_txt_file == "/obj/dist/firefox-156.0a1.en-US.win64_info.txt"
    )
    assert paths.mozinfo_file == "/obj/dist/firefox-156.0a1.en-US.win64.mozinfo.json"
    assert paths.jsshell == "/obj/dist/jsshell-win64.zip"


def test_package_paths_pkg_path():
    paths = PackagePaths(substs=_SUBSTS, dist_dir="/obj/dist", pkg_path="win64/")

    assert paths.pkg_output_dir == "/obj/dist/win64/"
    assert paths.package == "win64/firefox-156.0a1.en-US.win64.zip"
    assert paths.sourcestamp_file == "/obj/dist/win64/firefox-156.0a1.en-US.win64.txt"
    assert (
        paths.symbol_archive_basename
        == "firefox-156.0a1.en-US.win64.crashreporter-symbols"
    )
    assert (
        paths.symbol_gtest_archive_basename
        == "firefox-156.0a1.en-US.win64.crashreporter-symbols-gtest"
    )
    assert (
        paths.symbol_gtest_full_archive_basename
        == "firefox-156.0a1.en-US.win64.crashreporter-symbols-gtest-full"
    )


def test_package_paths_pkg_path_without_slash():
    paths = PackagePaths(substs=_SUBSTS, dist_dir="/obj/dist", pkg_path="win64")

    assert paths.package == "win64/firefox-156.0a1.en-US.win64.zip"


def test_package_paths_installer():
    paths = PackagePaths(substs=_SUBSTS, dist_dir="/obj/dist")

    assert paths.installer_basename == "firefox-156.0a1.en-US.win64.installer"
    assert (
        paths.installer_package == "/obj/dist/firefox-156.0a1.en-US.win64.installer.exe"
    )
    assert paths.stub_installer_basename == "firefox-156.0a1.en-US.win64.installer-stub"

    elsewhere = PackagePaths(
        substs={**_SUBSTS, "OS_TARGET": "Linux"}, dist_dir="/obj/dist"
    )

    assert elsewhere.installer_package is None


def test_package_paths_update_framework_archive():
    paths = PackagePaths(substs=_SUBSTS, dist_dir="/obj/dist")

    assert paths.update_framework_artifacts_archive_basename is None

    mac = PackagePaths(substs={**_SUBSTS, "OS_ARCH": "Darwin"}, dist_dir="/obj/dist")

    assert (
        mac.update_framework_artifacts_archive_basename
        == "firefox-156.0a1.en-US.win64.update_framework_artifacts"
    )


def test_package_paths_suffix():
    paths = PackagePaths(substs=_SUBSTS, dist_dir="/obj/dist")

    assert paths.package == "firefox-156.0a1.en-US.win64.zip"


def test_package_paths_simple_name():
    paths = PackagePaths(
        substs={**_SUBSTS, "MOZ_SIMPLE_PACKAGE_NAME": "target"},
        dist_dir="/obj/dist",
    )

    assert paths.basename == "target"
    assert paths.package == "target.zip"
    assert paths.sourcestamp_file == "/obj/dist/target.txt"


def test_package_paths_langpack():
    substs = {**_SUBSTS, "PKG_LANGPACK_PATH": "win64/xpi/"}
    paths = PackagePaths(substs=substs, dist_dir="/obj/dist", ab_cd="de")

    assert paths.langpack == "win64/xpi/firefox-156.0a1.de.langpack.xpi"

    simple = PackagePaths(
        substs=substs, dist_dir="/obj/dist", ab_cd="de", simple_name="target"
    )

    assert simple.langpack == "target.langpack.xpi"


def test_configured_package_paths_langpack():
    substs = {**_SUBSTS, "PKG_LANGPACK_PATH": "win64/xpi/"}
    for environ, langpack in (
        ({"PKG_LANGPACK_PATH": "xpi/"}, "xpi/firefox-156.0a1.de.langpack.xpi"),
        ({"PKG_LANGPACK_PATH": ""}, "firefox-156.0a1.de.langpack.xpi"),
        ({"PKG_LANGPACK_BASENAME": "langpack-de"}, "win64/xpi/langpack-de.xpi"),
        ({"PKG_LANGPACK_BASENAME": ""}, "win64/xpi/firefox-156.0a1.de.langpack.xpi"),
    ):
        paths = configured_package_paths(
            substs=substs, topobjdir="/obj", ab_cd="de", environ=environ
        )

        assert paths.langpack == langpack
        assert paths.langpack_file == f"/obj/dist/{langpack}"


def test_configured_package_paths_simple_name():
    paths = configured_package_paths(
        substs=_SUBSTS,
        topobjdir="/obj",
        environ={"MOZ_SIMPLE_PACKAGE_NAME": "target"},
    )

    assert paths.basename == "target"


def test_all_locales():
    assert all_locales(["de", "fr"]) == ["de", "fr", "en-US"]


def test_all_locales_with_en_us():
    assert all_locales(["en-US", "de"]) == ["en-US", "de"]


def test_all_locales_empty():
    assert all_locales([]) == ["en-US"]


def test_multilocale_content():
    assert multilocale_content(["de", "fr"]) == "de,fr,en-US\n"


def test_echo_command(monkeypatch, capsys):
    monkeypatch.setenv("BUILD_VERBOSE_LOG", "1")
    echo_command(["tar", "-cf", "a b.tar", "firefox"])
    assert capsys.readouterr().out == "tar -cf 'a b.tar' firefox\n"


def test_echo_command_quiet(monkeypatch, capsys):
    monkeypatch.delenv("BUILD_VERBOSE_LOG", raising=False)
    echo_command(["tar", "-cf", "a.tar", "firefox"])
    assert capsys.readouterr().out == ""


_WINDOWS_AUTOMATION = {
    **_SUBSTS,
    "MOZ_BUILD_APP": "browser",
    "MOZ_PKG_FORMAT": "ZIP",
    "MOZ_AUTOMATION": "1",
    "COMPILE_ENVIRONMENT": "1",
    "MOZ_INCLUDE_SOURCE_INFO": "1",
    "MOZ_PACKAGE_JSSHELL": "1",
    "MOZ_PKG_LANGPACK_LOCALES_DIR": "browser/locales",
    "MOZ_STUB_INSTALLER": "1",
    "PKG_LANGPACK_PATH": "win64/xpi/",
}

_PACKAGE_CONFIGURATIONS = {
    "windows automation": _WINDOWS_AUTOMATION,
    "local": {
        **_SUBSTS,
        "MOZ_BUILD_APP": "browser",
        "MOZ_PKG_FORMAT": "ZIP",
        "COMPILE_ENVIRONMENT": "1",
        "MOZ_PKG_LANGPACK_LOCALES_DIR": "browser/locales",
        "BUILD_BACKENDS": ["FasterMake+RecursiveMake"],
    },
    "macOS artifact": {
        **_SUBSTS,
        "MOZ_BUILD_APP": "browser",
        "OS_ARCH": "Darwin",
        "OS_TARGET": "Darwin",
        "MOZ_WIDGET_TOOLKIT": "cocoa",
        "MOZ_PKG_FORMAT": "DMG",
        "MOZ_PKG_MANIFEST": "browser/installer/package-manifest",
        "MOZ_MACBUNDLE_NAME": "Firefox Nightly.app",
        "PKG_SUFFIX": ".dmg",
        "MOZ_ARTIFACT_BUILDS": "1",
        "MOZ_AUTOMATION": "1",
        "MOZ_SIMPLE_PACKAGE_NAME": "target",
        "MOZ_PKG_LANGPACK_LOCALES_DIR": "browser/locales",
    },
    "android": {
        **_SUBSTS,
        "MOZ_BUILD_APP": "mobile/android",
        "OS_ARCH": "Linux",
        "OS_TARGET": "Android",
        "MOZ_PKG_FORMAT": "APK",
        "PKG_SUFFIX": ".apk",
        "COMPILE_ENVIRONMENT": "1",
        "MOZ_AUTOMATION": "1",
        "MOZ_APPSERVICES_IN_TREE": "1",
        "MOZ_LIBMEGAZORD_ARTIFACTS": "1",
    },
}


def _commands(actions):
    """The action module and the arguments of each target, by name."""
    return {
        action.id: (
            action.steps[0].module.rpartition(".")[2],
            *(arg.text for arg in action.steps[0].args),
        )
        for action in actions
        if action.category != "upload"
    }


def _paths(paths):
    return [path.path for path in paths]


def test_package_actions():
    actions = _commands(package_actions(_WINDOWS_AUTOMATION))

    assert list(actions) == [
        "stage-package",
        "package-dupes",
        "package-sourcestamp",
        "package-archive",
        "package-installer",
        "package-info",
        "package-mozharness",
        "package-jsshell",
        "package-xpt",
        "package-langpack",
    ]


_BROWSER = {**_SUBSTS, "MOZ_BUILD_APP": "browser"}
_MACOS = {"MOZ_WIDGET_TOOLKIT": "cocoa", "OS_ARCH": "Darwin"}
_BASENAME = "firefox-156.0a1.en-US.win64"
_SOURCESTAMP = (
    "make_sourcestamp_file",
    "--output",
    f"dist/{_BASENAME}.txt",
    "--buildid-header",
    "buildid.h",
)
_LANGPACK = {"MOZ_PKG_LANGPACK_LOCALES_DIR": "browser/locales"}
_INSTGEN = "browser/installer/windows/instgen"


def _zip(source, archive, pattern):
    return ("zip", "--error-if-empty", "-C", source, archive, pattern)


@pytest.mark.parametrize(
    "target,substs,command",
    [
        ("package-archive", {}, ("package_archive", "--ab-cd=en-US")),
        ("package-sourcestamp", {}, _SOURCESTAMP),
        (
            "package-sourcestamp",
            {"MOZ_INCLUDE_SOURCE_INFO": "1"},
            (*_SOURCESTAMP, "--source-repo-header", "source-repo.h"),
        ),
        (
            "package-mozharness",
            {"MOZ_AUTOMATION": "1"},
            ("test_archive", "mozharness", "dist/mozharness.zip"),
        ),
        (
            "package-jsshell",
            {"MOZ_PACKAGE_JSSHELL": "1"},
            (
                "zip",
                "-C",
                "dist/bin",
                "--strip",
                "../jsshell-win64.zip",
                "--files-from",
                "jsshell-archive.list",
            ),
        ),
        (
            "package-xpt",
            {"COMPILE_ENVIRONMENT": "1"},
            _zip(
                "config/makefiles/xpidl",
                f"../../../dist/{_BASENAME}.xpt_artifacts.zip",
                "*.xpt",
            ),
        ),
        (
            "package-xpt",
            {"MOZ_ARTIFACT_BUILDS": "1"},
            _zip("dist/xpt_artifacts", f"../{_BASENAME}.xpt_artifacts.zip", "*.xpt"),
        ),
        (
            "package-update-framework",
            {**_MACOS, "COMPILE_ENVIRONMENT": "1"},
            _zip(
                "dist/update_framework_artifacts",
                f"../{_BASENAME}.update_framework_artifacts.zip",
                "*.framework",
            ),
        ),
        (
            "package-libmegazord",
            {"MOZ_APPSERVICES_IN_TREE": "1", "MOZ_LIBMEGAZORD_ARTIFACTS": "1"},
            (
                "package_libmegazord_artifacts",
                "--dist-bin",
                "dist/bin",
                f"dist/{_BASENAME}.libmegazord_so_artifacts.zip",
            ),
        ),
    ],
)
def test_package_action_commands(target, substs, command):
    assert _commands(package_actions({**_BROWSER, **substs}))[target] == command


@pytest.mark.parametrize(
    "target,substs,declared",
    [
        ("package-installer", {"MOZ_PKG_FORMAT": "ZIP"}, True),
        ("package-installer", {"MOZ_PKG_FORMAT": "TAR"}, False),
        ("package-installer", {"MOZ_PKG_FORMAT": "ZIP", "OS_ARCH": "Linux"}, False),
        ("package-jsshell", {}, False),
        ("package-xpt", {}, False),
        ("package-analysis-archives", {}, False),
        ("package-analysis-archives", {"MOZ_CODE_COVERAGE": "1"}, True),
        ("package-analysis-archives", {"ENABLE_MOZSEARCH_PLUGIN": "1"}, True),
        ("package-langpack", {}, False),
        ("package-langpack", _LANGPACK, True),
        (
            "package-langpack",
            {**_LANGPACK, "BUILD_BACKENDS": ["FasterMake+RecursiveMake"]},
            False,
        ),
    ],
)
def test_package_actions_declared(target, substs, declared):
    actions = _commands(package_actions({**_BROWSER, **substs}))

    assert (target in actions) == declared


@pytest.mark.parametrize(
    "substs,outputs",
    [
        ({}, [f"{_INSTGEN}/setup.exe", f"dist/{_BASENAME}.installer.exe"]),
        (
            {"MOZ_STUB_INSTALLER": "1"},
            [
                f"{_INSTGEN}/setup.exe",
                f"{_INSTGEN}/setup-stub.exe",
                f"dist/{_BASENAME}.installer.exe",
                f"dist/{_BASENAME}.installer-stub.exe",
            ],
        ),
        (
            {"MOZ_STUB_INSTALLER": "1", "MOZ_AUTOMATION": "1"},
            [f"{_INSTGEN}/setup.exe", f"{_INSTGEN}/setup-stub.exe"],
        ),
    ],
)
def test_package_installer_outputs(substs, outputs):
    actions = {
        action.id: action
        for action in package_actions({**_BROWSER, "MOZ_PKG_FORMAT": "ZIP", **substs})
    }
    installer = actions["package-installer"]

    assert _paths(output.path for output in installer.outputs) == outputs


@pytest.mark.parametrize(
    "substs,staged_from",
    [
        ({}, "dist/bin"),
        ({"MOZ_MACBUNDLE_NAME": "Nightly.app"}, "dist/bin"),
        (
            {"MOZ_MACBUNDLE_NAME": "Nightly.app", "MOZ_PKG_MANIFEST": "manifest"},
            "dist/Nightly.app",
        ),
    ],
)
def test_package_stage_input(substs, staged_from):
    actions = {action.id: action for action in package_actions({**_BROWSER, **substs})}

    assert _paths(actions["stage-package"].inputs) == [staged_from]


@pytest.mark.parametrize(
    "substs,rewrite",
    [
        ({**_MACOS, "MOZ_ASAN": "1"}, True),
        ({**_MACOS, "LIBFUZZER": "1"}, True),
        ({**_MACOS, "MOZ_UBSAN": "1"}, True),
        (_MACOS, False),
        ({"MOZ_WIDGET_TOOLKIT": "gtk", "OS_ARCH": "Linux", "MOZ_ASAN": "1"}, False),
        ({"MOZ_WIDGET_TOOLKIT": "uikit", "OS_ARCH": "Darwin", "MOZ_ASAN": "1"}, False),
    ],
)
def test_rewrite_sanitizer_dylib(substs, rewrite):
    assert rewrite_sanitizer_dylib(substs) is rewrite


def test_package_actions_locale():
    actions = _commands(package_actions(_WINDOWS_AUTOMATION, "multi"))

    assert actions["stage-package"] == ("package_configured_stage", "--ab-cd=multi")
    assert "dist/firefox-156.0a1.multi.win64.txt" in actions["package-sourcestamp"]


@pytest.mark.parametrize("name", _PACKAGE_CONFIGURATIONS)
def test_package_action_paths(name):
    substs = _PACKAGE_CONFIGURATIONS[name]
    actions = {action.id: action for action in package_actions(substs)}
    paths = PackagePaths(substs=substs, dist_dir="dist")
    staged = f"dist/{paths.pkg_dir}"
    package = f"dist/{paths.package}"

    stage = actions["stage-package"]
    assert (stage.outputs[0].path.path, stage.outputs[0].directory) == (staged, True)
    assert stage.input_discovery == "untracked"

    archive = actions["package-archive"]
    assert _paths(archive.inputs) == [staged]
    outputs = _paths(output.path for output in archive.outputs)
    if substs["MOZ_PKG_FORMAT"] == "APK":
        assert outputs == ["dist/package_name.txt"]
        assert "upload-package-archive" not in actions
    else:
        assert outputs == [package, "dist/package_name.txt"]
        upload = actions["upload-package-archive"]
        assert upload.category == "upload"
        assert _paths(upload.inputs) == [package]

    if "package-langpack" in actions:
        langpack = _paths(output.path for output in actions["package-langpack"].outputs)
        assert langpack == [f"dist/{paths.langpack}", "dist/xpi-stage/locale-en-US"]
    # What only automation runs is not part of `package` in other builds.
    for target in ("package-dupes", "package-info", "package-mozharness"):
        assert (target in actions) == bool(substs.get("MOZ_AUTOMATION"))
    if substs.get("MOZ_AUTOMATION"):
        assert _paths(actions["package-dupes"].inputs) == [staged]
        assert _paths(actions["package-info"].inputs) == [package, "mozinfo.json"]


if __name__ == "__main__":
    mozunit.main()
