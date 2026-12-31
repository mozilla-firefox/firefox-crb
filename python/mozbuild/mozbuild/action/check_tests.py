# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import argparse
import os
import subprocess
import sys

import buildconfig
import mozpack.path as mozpath
from mozfile import json


def run_test(test):
    if missing := [
        p for p in (test["argv"][0], *test["depends"]) if not os.path.exists(p)
    ]:
        print(f"Missing check test inputs: {', '.join(missing)}", file=sys.stderr)
        return 1
    argv = test["argv"]
    if os.name == "nt" and argv[0].endswith(".sh"):
        argv = ["sh", *argv]
    if description := test["description"]:
        print(f"Running {description}", flush=True)
    try:
        status = subprocess.call(
            argv, cwd=test["cwd"], env={**os.environ, **test["env"]}
        )
    except OSError as e:
        print(f"Running {argv[0]} failed: {e}", file=sys.stderr)
        return 1
    if status:
        print(f"{' '.join(argv)} failed with status {status}", file=sys.stderr)
    return status


def main(argv):
    parser = argparse.ArgumentParser(
        description="Run one of the build system tests of the `check` automation step."
    )
    parser.add_argument(
        "test",
        type=int,
        metavar="INDEX",
        help="The index of the test in the tests of check-tests.json.",
    )
    args = parser.parse_args(argv)
    path = mozpath.join(buildconfig.topobjdir, "check-tests.json")
    with open(path, encoding="utf-8") as fh:
        tests = json.load(fh)["tests"]
    return run_test(tests[args.test])


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
