# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Check the staged application tree for duplicated files."""

from __future__ import annotations

import sys

from mozbuild.action import find_dupes
from mozbuild.packaging import (
    PackageOptions,
    configured_package,
    echo_command,
    package_defines,
    package_parser,
)


def package_dupes(package: PackageOptions) -> int:
    substs = package.substs
    argv = [
        f"-D{define}" for define in package_defines(substs=substs, ab_cd=package.ab_cd)
    ]
    if substs.get("MOZ_PKG_WARN_DUPES"):
        argv.append("-w")
    for allowlist in substs.get("MOZ_PKG_ALLOWED_DUPES", []):
        argv += ["-f", allowlist]
    argv.append(package.staged)
    echo_command(["find_dupes", *argv])
    return find_dupes.main(argv)


def main(argv: list[str]) -> int:
    args = package_parser(__doc__).parse_args(argv)
    return package_dupes(configured_package(args.ab_cd))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
