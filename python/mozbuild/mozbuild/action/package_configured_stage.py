# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Stage the application tree the application package is archived from."""

from __future__ import annotations

import os
import shlex
import subprocess
import sys
from pathlib import Path
from typing import Iterable, Sequence

import mozpack.path as mozpath

from mozbuild.action import locale_manifest
from mozbuild.action.package_analysis_archives import check_fetches_dir
from mozbuild.action.package_stage import package_stage
from mozbuild.packaging import (
    CHROME_STAGE_DIR,
    PackageOptions,
    all_locales,
    chrome_stage_prefix,
    configured_package,
    echo_command,
    locale_manifest_file,
    multilocale_content,
    no_pkg_files,
    package_defines,
    package_parser,
    rewrite_sanitizer_dylib,
)


def _stage(
    *,
    locale_manifest_path: str,
    base_path: str,
    locales: Iterable[str],
    locale_entries: Sequence[str] = (),
    defines: Iterable[str] = (),
    **package_stage_args,
) -> int:
    locales = all_locales(locales)

    locale_manifest.write_locale_manifest(
        Path(locale_manifest_path), base_path, locales, locale_entries
    )

    return package_stage(
        defines=[f"PKG_LOCALE_MANIFEST={locale_manifest_path}", *defines],
        **package_stage_args,
    )


def _check_symbol_archives(package: PackageOptions) -> int:
    kind = package.substs.get("MOZ_ARTIFACT_BUILD_SYMBOLS")
    if not (package.automation and kind):
        return 0
    if not (upload_dir := package.environ.get("UPLOAD_DIR")):
        print(
            "UPLOAD_DIR is not set, so the symbol archives the artifact "
            "build downloaded cannot be found.",
            file=sys.stderr,
        )
        return 1
    paths = package.paths
    archives = [mozpath.join(upload_dir, f"{paths.symbol_archive_basename}.zip")]
    if kind == "full":
        archives.append(
            mozpath.join(upload_dir, f"{paths.symbol_full_archive_basename}.tar.zst")
        )
    for archive in archives:
        if not os.path.exists(archive):
            print(
                f"Expected symbol archive {archive} not found. This should have "
                "been created by artifacts.py during artifact installation. "
                "Check that UPLOAD_DIR is set correctly and that symbols were "
                "downloaded.",
                file=sys.stderr,
            )
            return 1
    return 0


def package_configured_stage(package: PackageOptions) -> int:
    substs = package.substs
    environ = package.environ
    dist = package.dist
    binpath = substs["MOZ_PKG_BINPATH"]
    manifest = substs.get("MOZ_PKG_MANIFEST")
    locales = environ.get("MOZ_CHROME_MULTILOCALE", "").split()

    destination = package.staged
    if not manifest and substs.get("MOZ_MACBUNDLE_NAME") and binpath:
        destination = mozpath.join(package.staged, binpath)

    if rc := _check_symbol_archives(package) or check_fetches_dir(package):
        return rc

    prefix = chrome_stage_prefix(substs)
    extra_sources = []
    for locale in locales:
        if locale == "en-US":
            continue
        chrome_stage = mozpath.join(dist, CHROME_STAGE_DIR, f"locale-{locale}")
        if not os.path.isdir(mozpath.join(chrome_stage, prefix)):
            print(
                f"No chrome files are staged for locale {locale} in "
                f"{chrome_stage}. Run `./mach build chrome-{locale}` first.",
                file=sys.stderr,
            )
            return 1
        extra_sources.append(chrome_stage)
    contents = None
    if extra_sources:
        contents = {
            mozpath.join(prefix, "res", "multilocale.txt"): multilocale_content(
                locales
            ).encode()
        }

    omni = substs["MOZ_PACKAGER_FORMAT"] == "omni"
    jarlog = substs.get(
        "PGO_JARLOG_PATH",
        mozpath.join(package.topobjdir, "jarlog", f"{package.ab_cd}.log"),
    )

    if rc := _stage(
        locale_manifest_path=mozpath.join(
            package.topobjdir, locale_manifest_file(substs)
        ),
        base_path="@BINPATH@" if package.android else "@RESPATH@",
        locales=locales,
        locale_entries=substs.get("MOZ_CHROME_LOCALE_ENTRIES", []),
        source=dist,
        extra_sources=extra_sources,
        contents=contents,
        destination=destination,
        manifest=manifest,
        removals=substs.get("MOZ_PKG_REMOVALS"),
        defines=package_defines(substs=substs, ab_cd=package.ab_cd),
        no_pkg_files=no_pkg_files(
            has_manifest=bool(manifest), dmd=bool(substs.get("MOZ_DMD"))
        ),
        package_format=substs["MOZ_PACKAGER_FORMAT"],
        non_resources=(
            shlex.split(substs.get("NON_OMNIJAR_FILES", "")) if omni else []
        ),
        jarlog=jarlog if os.path.exists(jarlog) else None,
        compress=substs.get("JAR_COMPRESSION", "deflate"),
        minify=bool(substs.get("MOZ_PACKAGER_MINIFY")),
        minify_js=bool(substs.get("MOZ_PACKAGER_MINIFY_JS")),
        minify_pdfjs=bool(substs.get("MOZ_PACKAGER_MINIFY_PDFJS")),
        ignore_errors=environ.get(
            "MOZ_PKG_FATAL_WARNINGS", substs.get("MOZ_PKG_FATAL_WARNINGS")
        )
        in (None, "", "0"),
        ignore_broken_symlinks=not package.automation,
    ):
        return rc
    if not rewrite_sanitizer_dylib(substs):
        return 0
    argv = [
        sys.executable,
        mozpath.join(package.topsrcdir, "build/unix/rewrite_sanitizer_dylib.py"),
        mozpath.join(package.staged, binpath),
    ]
    echo_command(argv)
    return subprocess.call(argv)


def main(argv: list[str]) -> int:
    args = package_parser(__doc__).parse_args(argv)
    return package_configured_stage(configured_package(args.ab_cd))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
