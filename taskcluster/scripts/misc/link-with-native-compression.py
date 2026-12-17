# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import argparse
import json
import os
import re
import stat
import subprocess
import time
from pathlib import Path


def compress_completed_objects(directory, compressor, log, command):
    processed = set()
    pattern = re.compile(r"(\d+)\.arm64\.lto\.o")
    env = {**os.environ, "RAYON_NUM_THREADS": "2"}
    with log.open("w") as stream, subprocess.Popen(command) as linker:
        try:
            while linker.poll() is None:
                entries = [
                    (int(match[1]), file)
                    for file in directory.iterdir()
                    if (match := pattern.fullmatch(file.name))
                ]
                newest = max((index for index, _ in entries), default=-1)
                ready = []
                # The pinned Mach-O linker writes these indexes in order,
                # closing each output before it opens the next one.
                for index, file in entries:
                    if index >= newest or file in processed:
                        continue
                    processed.add(file)
                    before = file.lstat()
                    if (
                        stat.S_ISREG(before.st_mode)
                        and before.st_nlink == 1
                        and before.st_size >= 32768
                    ):
                        ready.append((file, before))

                for start in range(0, len(ready), 128):
                    batch = ready[start : start + 128]
                    subprocess.run(
                        [
                            compressor,
                            "compress",
                            "--verify",
                            "--quiet",
                            "--",
                            *(file for file, _ in batch),
                        ],
                        check=True,
                        env=env,
                    )
                    saved = 0
                    for file, before in batch:
                        after = file.stat()
                        if (before.st_mtime_ns, before.st_size) != (
                            after.st_mtime_ns,
                            after.st_size,
                        ):
                            raise ValueError(
                                f"Compression changed size or mtime of {file}"
                            )
                        saved += before.st_blocks - after.st_blocks
                    stream.write(
                        json.dumps({
                            "objects": len(batch),
                            "saved_kib": saved / 2,
                            "linker_running": linker.poll() is None,
                        })
                        + "\n"
                    )
                    stream.flush()
                if linker.poll() is None:
                    time.sleep(0.5)
        except BaseException:
            if linker.poll() is None:
                linker.terminate()
            raise
    return linker.returncode


parser = argparse.ArgumentParser()
parser.add_argument("directory", type=Path)
parser.add_argument("compressor", type=Path)
parser.add_argument("log", type=Path)
parser.add_argument("command", nargs=argparse.REMAINDER)
args = parser.parse_args()
raise SystemExit(
    compress_completed_objects(args.directory, args.compressor, args.log, args.command)
)
