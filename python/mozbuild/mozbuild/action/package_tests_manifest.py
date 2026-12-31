# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Write the manifest that names the test archives of a package."""

import subprocess
import sys

import buildconfig

from mozbuild.action.package_tests import write_test_packages_manifest


def main(argv):
    basename, manifest = argv
    try:
        write_test_packages_manifest(
            buildconfig.substs, buildconfig.topsrcdir, basename, manifest
        )
    except subprocess.CalledProcessError as e:
        return e.returncode
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
