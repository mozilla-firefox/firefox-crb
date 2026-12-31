# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Upload the package artifacts and their checksums."""

from __future__ import annotations

import argparse
import glob
import os
import sys
from typing import Optional, Sequence

import buildconfig
import checksums
import mozpack.path as mozpath
import upload
from mozfile import json

from mozbuild.action.package_upload_file import DIGESTS as _DIGESTS
from mozbuild.action.package_upload_file import file_state as _state
from mozbuild.build_markers import build_marker
from mozbuild.packaging import UPLOAD_RECORDS, PackagePaths, files_to_upload


def _uploaded(upload_path: str, file: str, base_path: str) -> str:
    """Where ``upload.CopyFilesLocally`` writes ``file``."""
    file = os.path.abspath(file)
    path = upload_path if upload_path.endswith("/") else f"{upload_path}/"
    directory = upload.GetBaseRelativePath(path, file, os.path.abspath(base_path))
    return os.path.join(directory, os.path.basename(file))


def _uploaded_records(records: str, upload_path: str) -> dict[str, dict]:
    """The record of each file that is still in ``upload_path`` as the target
    that wrote the file uploaded it."""
    current = {}
    for path in glob.glob(mozpath.join(records, "*.json")):
        with open(path) as fh:
            for record in json.load(fh):
                uploaded = os.path.join(upload_path, record["file"])
                if os.path.exists(uploaded) and _state(uploaded) == record["uploaded"]:
                    current[record["file"]] = record
    return current


def package_upload(  # noqa: PLR0913
    *,
    upload_path: Optional[str] = None,
    base_path: Optional[str] = None,
    files: Sequence[str] = (),
    checksum_file: Optional[str] = None,
    ab_cd: str = "en-US",
    pkg_dir: Optional[str] = None,
    pkg_path: str = "",
    simple_package_name: Optional[str] = None,
    extra_files: Sequence[str] = (),
    digests: Sequence[str] = _DIGESTS,
) -> int:
    if files and extra_files:
        raise ValueError("extra_files cannot be combined with files")
    substs = buildconfig.substs
    topsrcdir = buildconfig.topsrcdir
    topobjdir = buildconfig.topobjdir
    dist = mozpath.join(topobjdir, "dist")
    base_path = base_path or dist
    paths = PackagePaths(
        substs=substs,
        dist_dir=dist,
        ab_cd=ab_cd,
        pkg_dir=pkg_dir,
        pkg_path=pkg_path,
        simple_name=simple_package_name or os.environ.get("MOZ_SIMPLE_PACKAGE_NAME"),
    )

    upload_path = upload_path or os.environ.get("UPLOAD_PATH")
    if not upload_path:
        print("UPLOAD_PATH is not set", file=sys.stderr)
        return 1
    if sys.platform == "win32":
        upload_path = upload.FixupMsysPath(upload_path)

    records = mozpath.join(topobjdir, UPLOAD_RECORDS)
    if not files:
        files = files_to_upload(
            substs=substs,
            paths=paths,
            topsrcdir=topsrcdir,
            topobjdir=topobjdir,
            ab_cd=ab_cd,
            extra_files=extra_files,
        )
    if not files:
        print("No files to upload", file=sys.stderr)
        return 1

    uploaded = _uploaded_records(records, upload_path)

    def current(file):
        destination = _uploaded(upload_path, file, base_path)
        # The target that wrote the file linked it into the upload directory.
        if os.path.exists(destination) and os.path.samefile(file, destination):
            return True
        record = uploaded.get(mozpath.relpath(destination, upload_path))
        return bool(record) and _state(file) == record["source"]

    files = [f for f in files if not current(f)]
    with build_marker("upload", f"{len(files)} files"):
        upload.CopyFilesLocally(upload_path, files, base_path=base_path, verbose=True)

    checksum_file = checksum_file or paths.checksums_file
    checksum_name = mozpath.basename(checksum_file)
    checksum_dir = mozpath.dirname(checksum_file)
    if checksum_dir:
        os.makedirs(checksum_dir, exist_ok=True)
    with build_marker("checksums", checksum_name):
        checksums.process_files(
            [upload_path],
            checksum_file,
            [*digests],
            # `process_files` names a file with the separators of the platform.
            known={
                (os.path.normpath(file), digest): checksum
                for file, record in _uploaded_records(records, upload_path).items()
                for digest, checksum in record["digests"].items()
            },
        )

    with build_marker("upload", checksum_name):
        upload.CopyFilesLocally(
            upload_path, [checksum_file], base_path=base_path, verbose=True
        )
    return 0


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Upload the package artifacts and their checksums."
    )
    parser.add_argument(
        "--upload-path",
        metavar="DIR",
        help="Directory to copy the artifacts into. Defaults to UPLOAD_PATH.",
    )
    parser.add_argument(
        "--base-path",
        metavar="DIR",
        help="Preserve artifact paths relative to this directory",
    )
    parser.add_argument(
        "--file",
        action="append",
        default=[],
        dest="files",
        metavar="PATH",
        help="Artifact to upload. Repeatable, and replaces the computed list "
        "rather than adding to it, so it cannot be combined with --extra-file.",
    )
    parser.add_argument("--checksum-file", metavar="PATH", help="Checksums to write")
    parser.add_argument("--ab-cd", default="en-US", help="The locale being uploaded")
    parser.add_argument("--pkg-dir", help="Staged package directory name")
    parser.add_argument("--pkg-path", default="", help="Prefix inside the dist folder")
    parser.add_argument(
        "--simple-package-name",
        metavar="NAME",
        help="Package basename to use in place of the configured one",
    )
    parser.add_argument(
        "--extra-file",
        action="append",
        default=[],
        dest="extra_files",
        metavar="PATH",
        help="Extra artifact to upload, relative to the dist folder, added to "
        "the computed list. Repeatable.",
    )
    parser.add_argument(
        "--digest",
        action="append",
        dest="digests",
        metavar="ALGORITHM",
        help=f"Checksum algorithm. Repeatable. Defaults to {', '.join(_DIGESTS)}.",
    )
    return parser


def main(argv: list[str]) -> int:
    kwargs = vars(_parser().parse_args(argv))
    kwargs["digests"] = kwargs["digests"] or _DIGESTS
    return package_upload(**kwargs)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
