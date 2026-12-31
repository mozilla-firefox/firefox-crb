# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Stage the files of the common test archive into a directory."""

import sys

import buildconfig
import mozpack.path as mozpath

from mozbuild.action.package_tests import stage


def main(argv):
    (dest,) = argv
    stage(buildconfig.topsrcdir, mozpath.join(buildconfig.topobjdir, "dist"), dest)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
