# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Put the files a target wrote into the upload directory, and record their
checksums for the checksums file of the upload."""

from __future__ import annotations

import argparse
import os
import shutil
import sys
from concurrent.futures import ThreadPoolExecutor

import checksums
import mozpack.path as mozpath
from mozfile import json

from mozbuild.build_markers import build_marker
from mozbuild.packaging import upload_destination

DIGESTS = ("sha512", "md5", "sha1")


def file_state(path: str) -> list[int]:
    stat = os.stat(path)
    return [stat.st_size, stat.st_mtime_ns]


def _link(source: str, uploaded: str) -> None:
    os.makedirs(mozpath.dirname(uploaded), exist_ok=True)
    if os.path.lexists(uploaded):
        os.remove(uploaded)
    try:
        os.link(source, uploaded)
    except OSError:
        # The upload directory is on another file system.
        shutil.copy2(source, uploaded)


def upload_file(source: str, upload_path: str) -> dict:
    """Upload ``source`` and return its record."""
    uploaded = upload_destination(source, upload_path)
    name = mozpath.basename(source)
    with build_marker("upload", name):
        _link(source, uploaded)
    with build_marker("checksums", name), ThreadPoolExecutor() as executor:
        values = executor.map(lambda d: checksums.digest_file(uploaded, d), DIGESTS)
        return {
            "file": mozpath.relpath(uploaded, upload_path),
            "source": file_state(source),
            "uploaded": file_state(uploaded),
            "digests": dict(zip(DIGESTS, values)),
        }


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--upload-path", required=True, help="The upload directory")
    parser.add_argument("--record", required=True, help="The record to write")
    parser.add_argument("files", nargs="+", help="The files to upload")
    args = parser.parse_args(argv)

    # A target does not write every file it can write in every build.
    records = [
        upload_file(file, args.upload_path)
        for file in args.files
        if os.path.exists(file)
    ]
    os.makedirs(mozpath.dirname(os.path.abspath(args.record)), exist_ok=True)
    with open(f"{args.record}.tmp", "w") as fh:
        json.dump(records, fh)
    os.replace(f"{args.record}.tmp", args.record)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
