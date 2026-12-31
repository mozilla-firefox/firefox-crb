# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Generate the jsreftest manifests into a directory."""

import subprocess
import sys

import buildconfig

from mozbuild.action.package_tests import make_jsreftest_manifests


def main(argv):
    (dest,) = argv
    try:
        make_jsreftest_manifests(buildconfig.topsrcdir, dest)
    except subprocess.CalledProcessError as e:
        return e.returncode
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
