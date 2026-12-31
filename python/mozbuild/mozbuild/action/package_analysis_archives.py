# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Archive the code coverage data and the mozsearch indexes of the build."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import zipfile
from typing import Optional, Sequence

import mozpack.path as mozpath

from mozbuild.codecoverage import packager as coverage_packager
from mozbuild.packaging import (
    PackageOptions,
    configured_package,
    echo_command,
    package_parser,
)

_DIST_INCLUDE_MANIFEST = "_build_manifests/install/dist_include"
_MOZSEARCH_INDEX_DIR = "mozsearch_index"
_MOZSEARCH_JAVA_INDEX_DIR = "mozsearch_java_index"
_RUST_ANALYZER_CONFIG = "rust-analyzer.json"
_SCIP_INDEX = "index.scip"
_INDEX_COMPRESSION_LEVEL = 5


def check_fetches_dir(package: PackageOptions) -> int:
    if package.substs.get("ENABLE_MOZSEARCH_PLUGIN") and not package.environ.get(
        "MOZ_FETCHES_DIR"
    ):
        print(
            "MOZ_FETCHES_DIR is not set, so the toolchain the mozsearch SCIP "
            "index is built with cannot be found.",
            file=sys.stderr,
        )
        return 1
    return 0


def _mach(topsrcdir: str, *args: str, cwd: Optional[str] = None) -> int:
    argv = [sys.executable, mozpath.join(topsrcdir, "mach"), *args]
    echo_command(argv)
    return subprocess.call(argv, cwd=cwd)


def _index_archive(source: str, output: str, names: Sequence[str] = (".",)) -> int:
    paths = []
    for name in names:
        top = mozpath.join(source, name)
        if os.path.isfile(top):
            paths.append(mozpath.normpath(name))
            continue
        for root, dirs, files in os.walk(top, followlinks=True):
            dirs.sort()
            relative = mozpath.relpath(root, source)
            paths += [
                mozpath.normpath(mozpath.join(relative, f)) for f in sorted(files)
            ]
    if not paths:
        print(f"No files added to {output}", file=sys.stderr)
        return 1

    temp = f"{output}.tmp"
    try:
        with zipfile.ZipFile(
            temp,
            "w",
            zipfile.ZIP_DEFLATED,
            compresslevel=_INDEX_COMPRESSION_LEVEL,
            allowZip64=True,
        ) as archive:
            for path in paths:
                archive.write(mozpath.join(source, path), path)
    except BaseException:
        if os.path.exists(temp):
            os.remove(temp)
        raise
    os.replace(temp, output)
    return 0


def _scip_index(
    *, topsrcdir: str, topobjdir: str, moz_fetches_dir: str, output: str
) -> int:
    config = mozpath.join(topobjdir, _RUST_ANALYZER_CONFIG)
    try:
        if rc := _mach(topsrcdir, "rust-analyzer-config", "-o", config, cwd=topsrcdir):
            return rc

        env = dict(os.environ)
        env["CARGO"] = mozpath.join(moz_fetches_dir, "rustc/bin/cargo")
        env["RUSTC"] = mozpath.join(moz_fetches_dir, "rustc/bin/rustc")
        argv = [
            mozpath.join(moz_fetches_dir, "rust-analyzer/bin/rust-analyzer"),
            "scip",
            ".",
            "--config-path",
            config,
        ]
        echo_command(argv)
        if rc := subprocess.call(argv, cwd=topsrcdir, env=env):
            return rc

        return _index_archive(topsrcdir, output, [_SCIP_INDEX])
    finally:
        if os.path.exists(config):
            os.remove(config)


def _mozsearch_archives(package: PackageOptions) -> int:
    paths = package.paths
    topsrcdir = package.topsrcdir
    topobjdir = package.topobjdir

    def output(basename, suffix="zip"):
        return mozpath.join(paths.pkg_output_dir, f"{basename}.{suffix}")

    if rc := _index_archive(
        mozpath.join(topobjdir, _MOZSEARCH_INDEX_DIR),
        output(paths.mozsearch_archive_basename),
    ):
        return rc

    shutil.copyfile(
        mozpath.join(topobjdir, _DIST_INCLUDE_MANIFEST),
        output(paths.mozsearch_includemap_basename, "map"),
    )

    if rc := _scip_index(
        topsrcdir=topsrcdir,
        topobjdir=topobjdir,
        moz_fetches_dir=package.environ["MOZ_FETCHES_DIR"],
        output=output(paths.mozsearch_scip_index_basename),
    ):
        return rc

    if not package.android:
        return 0
    if rc := _mach(topsrcdir, "android", "compile-all", cwd=topsrcdir):
        return rc
    return _index_archive(
        mozpath.join(topobjdir, _MOZSEARCH_JAVA_INDEX_DIR),
        output(paths.mozsearch_java_index_basename),
    )


def package_analysis_archives(package: PackageOptions) -> int:
    substs = package.substs
    paths = package.paths
    if rc := check_fetches_dir(package):
        return rc

    if rc := _mach(package.topsrcdir, "build-backend", "-b", "ChromeMap"):
        return rc

    if substs.get("MOZ_CODE_COVERAGE"):
        argv = [
            "--output-file",
            mozpath.join(
                paths.pkg_output_dir, f"{paths.code_coverage_archive_basename}.zip"
            ),
        ]
        echo_command(["codecoverage.packager", *argv])
        coverage_packager.cli(argv)

    if substs.get("ENABLE_MOZSEARCH_PLUGIN"):
        return _mozsearch_archives(package)
    return 0


def main(argv: list[str]) -> int:
    args = package_parser(__doc__).parse_args(argv)
    return package_analysis_archives(configured_package(args.ab_cd))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
