# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import subprocess
import sys

import buildconfig
import mozpack.path as mozpath


def main(argv):
    command = [buildconfig.substs["CCACHE"], "--show-adv-stats"]
    if upload_path := os.environ.get("UPLOAD_PATH"):
        try:
            stats = mozpath.join(upload_path, "sccache-stats.json")
            with open(stats, "w", encoding="utf-8") as fh:
                subprocess.call([*command, "--stats-format=json"], stdout=fh)
        except OSError:
            pass
    print("===SCCACHE STATS===", flush=True)
    subprocess.call(command)
    print("===================", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
