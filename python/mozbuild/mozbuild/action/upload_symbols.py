# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Upload a crash reporter symbols archive to the symbol server."""

import subprocess
import sys

import buildconfig
import mozpack.path as mozpath

_UPLOAD_SYMBOLS = "toolkit/crashreporter/tools/upload_symbols.py"


def main(argv):
    return subprocess.call([
        sys.executable,
        "-u",
        mozpath.join(buildconfig.topsrcdir, _UPLOAD_SYMBOLS),
        *argv,
    ])


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
