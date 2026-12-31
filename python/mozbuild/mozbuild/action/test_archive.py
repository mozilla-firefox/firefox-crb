# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

# This action is used to produce test archives.

import argparse
import os
import sys
import time

import buildconfig
import mozpack.path as mozpath
from manifestparser import TestManifest
from mozpack.archive import create_tar_gz_from_files, create_tar_zst_from_files
from mozpack.copier import FileRegistry
from mozpack.files import ExistingFile, FileFinder
from mozpack.manifests import InstallManifest
from mozpack.mozjar import JarWriter
from reftest import ReftestManifest

from mozbuild.dirutils import ensureParentDir
from mozbuild.test_archive_files import (
    MOCHITEST_TEST_ROOTS,
    archive_files,
    objdir_test_files,
)

OBJDIR_TEST_FILES = objdir_test_files(buildconfig.topobjdir)

ARCHIVE_FILES = archive_files(
    buildconfig.topsrcdir, buildconfig.topobjdir, buildconfig.substs
)


def find_generated_harness_files():
    # TEST_HARNESS_FILES end up in an install manifest at
    # $topsrcdir/_build_manifests/install/_tests.
    manifest = InstallManifest(
        mozpath.join(buildconfig.topobjdir, "_build_manifests", "install", "_tests")
    )
    registry = FileRegistry()
    manifest.populate_registry(registry)
    # Conveniently, the generated files we care about will already
    # exist in the objdir, so we can identify relevant files if
    # they're an `ExistingFile` instance.
    return [
        mozpath.join("_tests", p)
        for p in registry.paths()
        if isinstance(registry[p], ExistingFile)
    ]


def mochitest_perftest_entry():
    """Return an archive entry with the directories of the installed
    perftest.toml manifests and the support files they include with "!/"."""
    base = mozpath.join(buildconfig.topobjdir, "_tests", "testing")
    patterns = set()
    for root in MOCHITEST_TEST_ROOTS:
        for path, _ in FileFinder(base).find(f"mochitest/{root}/**/perftest.toml"):
            patterns.add(mozpath.join(mozpath.dirname(path), "**"))
            manifest = TestManifest([mozpath.join(base, path)], strict=False)
            for test in manifest.tests:
                for support in test.get("support-files", "").split():
                    if support.startswith("!/"):
                        patterns.update(
                            f"mochitest/{r}/{support[2:]}" for r in MOCHITEST_TEST_ROOTS
                        )
    return {
        "source": buildconfig.topobjdir,
        "base": "_tests/testing",
        "patterns": sorted(patterns),
    }


def jsreftest_entry():
    """Return an archive entry with the `JSTESTS_FILES` of the package_tests
    action."""
    from mozbuild.action.package_tests import JSTESTS_FILES

    tests = mozpath.join(buildconfig.topsrcdir, "js", "src", "tests")
    return {
        "source": buildconfig.topsrcdir,
        "base": "js/src/tests",
        "patterns": [
            f"{f}/**" if os.path.isdir(mozpath.join(tests, f)) else f
            for f in JSTESTS_FILES
        ],
        "ignore": ["**/jstests.list"],
        "dest": "jsreftest/tests/js/src/tests",
    }


def find_files(archive):
    extra_entries = []
    generated_harness_files = find_generated_harness_files()

    if archive == "common":
        # Construct entries ensuring all our generated harness files are
        # packaged in the common tests archive.
        packaged_paths = set()
        for entry in OBJDIR_TEST_FILES.values():
            pat = mozpath.join(entry["base"], entry["pattern"])
            del entry["pattern"]
            patterns = []
            for path in generated_harness_files:
                if mozpath.match(path, pat):
                    patterns.append(path[len(entry["base"]) + 1 :])
                    packaged_paths.add(path)
            if patterns:
                entry["patterns"] = patterns
                extra_entries.append(entry)
        entry = {"source": buildconfig.topobjdir, "base": "_tests", "patterns": []}
        for path in set(generated_harness_files) - packaged_paths:
            entry["patterns"].append(path[len("_tests") + 1 :])
        extra_entries.append(entry)
    elif archive == "mochitest-perftest":
        extra_entries.append(mochitest_perftest_entry())
    elif archive == "jsreftest":
        extra_entries.append(jsreftest_entry())

    for entry in ARCHIVE_FILES[archive] + extra_entries:
        source = entry["source"]
        dest = entry.get("dest")
        base = entry.get("base", "")

        pattern = entry.get("pattern")
        patterns = entry.get("patterns", [])
        if pattern:
            patterns.append(pattern)

        manifest = entry.get("manifest")
        manifests = entry.get("manifests", [])
        if manifest:
            manifests.append(manifest)
        if manifests:
            dirs = find_manifest_dirs(os.path.join(source, base), manifests)
            patterns.extend({f"{d}/**" for d in dirs})

        ignore = list(entry.get("ignore", []))
        ignore.extend(["**/.flake8", "**/.mkdir.done", "**/*.pyc"])

        if archive not in ("common", "updater-dep") and base.startswith("_tests"):
            # We may have generated_harness_files to exclude from this entry.
            for path in generated_harness_files:
                if path.startswith(base):
                    ignore.append(path[len(base) + 1 :])

        common_kwargs = {"find_dotfiles": True, "ignore": ignore}

        finder = FileFinder(os.path.join(source, base), **common_kwargs)

        for pattern in patterns:
            for raw_p, f in finder.find(pattern):
                p = mozpath.join(dest, raw_p) if dest else raw_p
                yield p, f


def find_manifest_dirs(topsrcdir, manifests):
    """Routine to retrieve directories specified in a manifest, relative to topsrcdir.

    It does not recurse into manifests, as we currently have no need for that.
    """
    dirs = set()

    for manifest_path in manifests:
        abs_manifest_path = os.path.join(topsrcdir, manifest_path)

        if abs_manifest_path.endswith(".ini") or abs_manifest_path.endswith(".toml"):
            test_manifest = TestManifest()
            test_manifest.read(abs_manifest_path)
            dirs |= set([os.path.dirname(m) for m in test_manifest.manifests()])

        elif abs_manifest_path.endswith(".list"):
            m = ReftestManifest()
            m.load(abs_manifest_path)
            dirs |= m.dirs

        else:
            raise Exception(
                f'"{os.path.splitext(abs_manifest_path)[1]}" is not a supported manifest format.'
            )

    dirs = {mozpath.normpath(d[len(topsrcdir) :]).lstrip("/") for d in dirs}

    # Filter out children captured by parent directories because duplicates
    # will confuse things later on.
    def parents(p):
        while True:
            p = mozpath.dirname(p)
            if not p:
                break
            yield p

    seen = set()
    for d in sorted(dirs, key=len):
        if not any(p in seen for p in parents(d)):
            seen.add(d)

    return sorted(seen)


def main(argv):
    parser = argparse.ArgumentParser(description="Produce test archives")
    parser.add_argument("archive", help="Which archive to generate")
    parser.add_argument("outputfile", help="File to write output to")

    args = parser.parse_args(argv)

    out_file = args.outputfile
    if not out_file.endswith((".tar.gz", ".tar.zst", ".zip")):
        raise Exception("expected tar.gz, tar.zst or zip output file")

    file_count = 0
    t_start = time.monotonic()
    ensureParentDir(out_file)
    res = find_files(args.archive)
    with open(out_file, "wb") as fh:
        # Experimentation revealed that level 5 is significantly faster and has
        # marginally larger sizes than higher values and is the sweet spot
        # for optimal compression. Read the detailed commit message that
        # introduced this for raw numbers.
        if out_file.endswith(".tar.gz"):
            files = dict(res)
            create_tar_gz_from_files(fh, files, compresslevel=5)
            file_count = len(files)
        elif out_file.endswith(".tar.zst"):
            files = dict(res)
            create_tar_zst_from_files(
                fh,
                files,
                compresslevel=5,
                threads=-1,
                processes=min(os.cpu_count() or 1, 16),
            )
            file_count = len(files)
        elif out_file.endswith(".zip"):
            with JarWriter(fileobj=fh, compress_level=5) as writer:
                for p, f in res:
                    writer.add(
                        p.encode("utf-8"), f.read(), mode=f.mode, skip_duplicates=True
                    )
                    file_count += 1
        else:
            raise Exception(f"unhandled file extension: {out_file}")

    duration = time.monotonic() - t_start
    zip_size = os.path.getsize(args.outputfile)
    basename = os.path.basename(args.outputfile)
    print(
        f"Wrote {file_count} files in {zip_size} bytes to {basename} in {duration:.2f}s"
    )


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
