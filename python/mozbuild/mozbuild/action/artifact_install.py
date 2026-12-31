# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import subprocess
import sys

import buildconfig
import mozpack.path as mozpath


def main(argv):
    command = [
        sys.executable,
        mozpath.join(buildconfig.topsrcdir, "mach"),
        "--log-no-times",
        "artifact",
        "install",
        *argv,
    ]
    if os.environ.get("BUILD_VERBOSE_LOG"):
        command.append("-v")
    return subprocess.call(command)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
