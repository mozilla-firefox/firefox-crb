# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Stage the C++ unit tests into a directory."""

import subprocess
import sys

import buildconfig
import mozpack.path as mozpath

from mozbuild.action.package_tests import stage_cppunittests, strip_command


def main(argv):
    (dest,) = argv
    substs = buildconfig.substs
    try:
        stage_cppunittests(
            substs,
            mozpath.join(buildconfig.topobjdir, "dist"),
            dest,
            strip_command(substs),
        )
    except subprocess.CalledProcessError as e:
        return e.returncode
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
