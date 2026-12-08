# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Install browsertime in tools/browsertime, or upgrade the pinned version.

Raptor and mozperftest install browsertime themselves when it is missing or
outdated. This script is for the browsertime toolchain task, and to upgrade
browsertime in-tree:

    ./mach python testing/performance/setup_browsertime.py [--upstream-url URL]
"""

import argparse
import logging
from pathlib import Path

from mozperfcommon import browsertime

BROWSERTIME_ROOT = Path(__file__).resolve().parents[2] / "tools" / "browsertime"


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--upstream-url",
        metavar="TARBALL_URL",
        help="Pin browsertime to this GitHub tarball URL (ending in "
        "/tarball/<40-char-sha>) and regenerate package-lock.json.",
    )
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(message)s")
    if args.upstream_url:
        browsertime.set_upstream_url(
            BROWSERTIME_ROOT / "package.json", args.upstream_url
        )
    browsertime.install(BROWSERTIME_ROOT, update=args.upstream_url is not None)


if __name__ == "__main__":
    main()
