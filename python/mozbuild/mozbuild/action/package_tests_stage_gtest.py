# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Stage the gtest files into a directory."""

import subprocess
import sys

import buildconfig
import mozpack.path as mozpath

from mozbuild.action.package_tests import stage_gtest, strip_command


def main(argv):
    (dest,) = argv
    topobjdir = buildconfig.topobjdir
    try:
        stage_gtest(
            buildconfig.topsrcdir,
            topobjdir,
            mozpath.join(topobjdir, "dist"),
            dest,
            strip_command(buildconfig.substs),
        )
    except subprocess.CalledProcessError as e:
        return e.returncode
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
