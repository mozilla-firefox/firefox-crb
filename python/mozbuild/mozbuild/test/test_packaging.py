# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import mozunit

from mozbuild import packaging
from mozbuild.packaging import (
    NO_PKG_FILES,
    PackagePaths,
    all_locales,
    configured_package_paths,
    echo_command,
    generated_sources_actions,
    jsshell_name,
    langpack_basename,
    multilocale_content,
    no_pkg_files,
    package_basename,
    quote_defines,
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


if __name__ == "__main__":
    mozunit.main()
