# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import argparse
import glob
import os
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

import buildconfig
import mozpack.path as mozpath

from mozbuild.action import download_wpt_manifest, process_install_manifest
from mozbuild.packaging import (
    JSREFTEST_MANIFESTS_DIR,
    TEST_STAGE_DIR,
    PackagePaths,
    test_archive_name,
)
from mozbuild.testing import install_all_test_files_args

TEST_EXTENSIONS = ("specialpowers@mozilla.org.xpi",)

# test files to be packaged.
JSTESTS_FILES = (
    "jsreftest.html",
    "shell.js",
    "browser.js",
    "js-test-driver-end.js",
    "user.js",
    "non262",
    "shell",
    "test",
    "test262",
)


def _empty(directory):
    if os.path.exists(directory):
        shutil.rmtree(directory)
    os.makedirs(directory)


def _copy(src, dest):
    if os.path.isdir(src):
        shutil.copytree(src, dest, copy_function=shutil.copy, dirs_exist_ok=True)
    else:
        shutil.copy(src, dest)


def _copy_contents(src, dest):
    os.makedirs(dest, exist_ok=True)
    for name in sorted(os.listdir(src)):
        if not name.startswith("."):
            _copy(mozpath.join(src, name), mozpath.join(dest, name))


def strip_command(substs):
    if (objcopy := substs.get("OBJCOPY")) and substs.get("PKG_STRIP"):
        return [objcopy, *substs.get("STRIP_FLAGS", ["--strip-unneeded"])]
    return None


def _install_binary(strip, src, dest):
    if strip:
        subprocess.check_call([*strip, src, dest])
    else:
        _copy(src, dest)


def stage_jstests(topsrcdir, stage):
    src = mozpath.join(topsrcdir, "js", "src", "tests")
    dest = f"{stage}/jsreftest/tests/js/src/tests"
    os.makedirs(dest, exist_ok=True)
    for name in JSTESTS_FILES:
        _copy(mozpath.join(src, name), mozpath.join(dest, name))
    subprocess.check_call([
        sys.executable,
        mozpath.join(src, "jstests.py"),
        "--make-manifests",
        dest,
    ])


def stage_cppunittests(substs, dist, dest, strip):
    _empty(dest)
    copy_pdbs = substs.get("MOZ_COPY_PDBS")
    bins = sorted(
        mozpath.normsep(b)
        for b in glob.glob(mozpath.join(dist, "cppunittests", "*"))
        if not (copy_pdbs and b.endswith(".pdb"))
    )
    for b in bins:
        _install_binary(strip, b, mozpath.join(dest, mozpath.basename(b)))
    if copy_pdbs:
        for b in bins:
            pdb = f"{mozpath.splitext(b)[0]}.pdb"
            _copy(pdb, mozpath.join(dest, mozpath.basename(pdb)))
    jsapi_tests = f"jsapi-tests{substs.get('BIN_SUFFIX', '')}"
    _install_binary(
        strip, mozpath.join(dist, "bin", jsapi_tests), mozpath.join(dest, jsapi_tests)
    )
    if copy_pdbs:
        _copy(mozpath.join(dist, "bin", "jsapi-tests.pdb"), dest)


def stage_gtest(topsrcdir, topobjdir, dist, dest, strip):
    _empty(dest)
    gtest_bin = f"{dest}/gtest_bin/gtest"
    os.makedirs(gtest_bin)
    if strip:
        # The libxul file basename will vary per platform. Fortunately
        # dependentlibs.list always lists the library name as its final line, so we
        # can get the value from there.
        with open(
            mozpath.join(dist, "bin", "dependentlibs.list"), encoding="utf-8"
        ) as fh:
            libxul = fh.read().splitlines()[-1]
        subprocess.check_call([
            *strip,
            mozpath.join(dist, "bin", "gtest", libxul),
            mozpath.join(gtest_bin, libxul),
        ])
    else:
        _copy(mozpath.join(dist, "bin", "gtest"), gtest_bin)
    buildid_pattern = mozpath.join(dist, "bin", "gtest", "*buildid.*")
    if not (buildids := sorted(glob.glob(buildid_pattern))):
        raise FileNotFoundError(f"No gtest buildid file matches {buildid_pattern}")
    for buildid in buildids:
        _copy(buildid, mozpath.join(gtest_bin, mozpath.basename(buildid)))
    _copy(mozpath.join(topobjdir, "_tests", "gtest"), dest)
    for name in (
        "gtest_filter_sets.py",
        "gtest_filter_sets.yml",
        "rungtests.py",
        "remotegtests.py",
        "suites.py",
        "mach_test_package_commands.py",
    ):
        shutil.copy(mozpath.join(topsrcdir, "testing", "gtest", name), dest)
    shutil.copy(mozpath.join(dist, "bin", "dependentlibs.list.gtest"), dest)
    shutil.copy(mozpath.join(topobjdir, "mozinfo.json"), dest)


def stage(topsrcdir, dist, stage_dir):
    _empty(stage_dir)
    for d in ("bin/components", "certs", "config", "modules", "tools/mach"):
        os.makedirs(f"{stage_dir}/{d}")

    _copy_contents(mozpath.join(topsrcdir, "testing", "config"), f"{stage_dir}/config")
    _copy_contents(mozpath.join(topsrcdir, "python", "mach"), f"{stage_dir}/tools/mach")
    shutil.copy(
        mozpath.join(topsrcdir, "testing", "tools", "mach_test_package_initialize.py"),
        f"{stage_dir}/tools/mach_initialize.py",
    )
    shutil.copy(mozpath.join(topsrcdir, "mach"), stage_dir)
    os.makedirs(f"{stage_dir}/extensions", exist_ok=True)
    for ext in TEST_EXTENSIONS:
        _copy(mozpath.join(dist, "xpi-stage", ext), f"{stage_dir}/extensions/{ext}")


def write_test_packages_manifest(substs, topsrcdir, basename, manifest):
    if os.path.exists(manifest):
        os.remove(manifest)
    os.makedirs(mozpath.dirname(os.path.abspath(manifest)), exist_ok=True)
    subprocess.check_call([
        sys.executable,
        mozpath.join(topsrcdir, "build", "gen_test_packages_manifest.py"),
        "--jsshell",
        substs["JSSHELL_NAME"],
        "--dest-file",
        manifest,
        *(
            arg
            for pkg in substs.get("TEST_PKGS_TARZST", [])
            for arg in (f"--{pkg}", test_archive_name(basename, pkg))
        ),
    ])


def make_jsreftest_manifests(topsrcdir, dest):
    if os.path.exists(dest):
        shutil.rmtree(dest)
    subprocess.check_call([
        sys.executable,
        mozpath.join(topsrcdir, "js", "src", "tests", "jstests.py"),
        "--make-manifests",
        dest,
    ])


def write_test_archives(archives, archive_dir, basename, topobjdir):
    def write(archive):
        if status := subprocess.call(
            [
                sys.executable,
                "-m",
                "mozbuild.action.test_archive",
                archive,
                mozpath.join(archive_dir, test_archive_name(basename, archive)),
            ],
            cwd=topobjdir,
        ):
            print(f"{archive} failed with status {status}", file=sys.stderr)
        return status

    with ThreadPoolExecutor(max_workers=os.cpu_count()) as executor:
        statuses = list(executor.map(write, archives))
    return next((status for status in statuses if status), 0)


def install_all_test_files(topobjdir):
    process_install_manifest.main(install_all_test_files_args(topobjdir))


def _parser():
    parser = argparse.ArgumentParser(
        description="Stage and archive the test packages of a locale."
    )
    parser.add_argument("--ab-cd", default="en-US", help="The locale being packaged")
    return parser


def main(argv):
    args = _parser().parse_args(argv)
    substs = buildconfig.substs
    topsrcdir = buildconfig.topsrcdir
    topobjdir = buildconfig.topobjdir
    dist = mozpath.join(topobjdir, "dist")
    stage_dir = mozpath.join(topobjdir, TEST_STAGE_DIR)
    paths = PackagePaths(
        substs=substs,
        dist_dir=dist,
        ab_cd=args.ab_cd,
        simple_name=os.environ.get("MOZ_SIMPLE_PACKAGE_NAME") or None,
    )
    archives = substs.get("TEST_PKGS_TARZST", [])
    strip = strip_command(substs)
    try:
        # Prepare _tests before any of the other staging/packaging steps.
        install_all_test_files(topobjdir)
        stage(topsrcdir, dist, f"{stage_dir}/common")
        if substs.get("COMPILE_ENVIRONMENT") and "cppunittest" in archives:
            stage_cppunittests(substs, dist, f"{stage_dir}/cppunittest", strip)
        if "gtest" in archives:
            stage_gtest(topsrcdir, topobjdir, dist, f"{stage_dir}/gtest", strip)
        write_test_packages_manifest(
            substs, topsrcdir, paths.basename, paths.test_packages_file
        )
        if "jsreftest" in archives:
            make_jsreftest_manifests(
                topsrcdir, mozpath.join(topobjdir, JSREFTEST_MANIFESTS_DIR)
            )
        if "web-platform" in archives and (status := download_wpt_manifest.main()):
            return status
    except subprocess.CalledProcessError as e:
        return e.returncode
    archive_dir = os.environ.get("UPLOAD_PATH") or paths.pkg_output_dir
    return write_test_archives(
        archives, os.path.abspath(archive_dir), paths.basename, topobjdir
    )


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
