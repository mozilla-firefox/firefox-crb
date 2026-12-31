# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Archive the staged application tree into the application package."""

from __future__ import annotations

import shlex
import sys

from mozbuild.action import package as package_action
from mozbuild.packaging import PackageOptions, configured_package, package_parser


def package_archive(package: PackageOptions) -> int:
    substs = package.substs
    paths = package.paths
    pkg_format = substs["MOZ_PKG_FORMAT"]
    if pkg_format != "APK":
        if rc := package_action.main([
            "--format",
            pkg_format,
            "--cwd",
            package.dist,
            "--pkg-dir",
            paths.pkg_dir,
            "--basename",
            paths.basename,
            "--tar",
            substs["TAR"],
            *shlex.split(substs.get("MOZ_PACKAGE_EXTRA_ARGS", "")),
        ]):
            return rc

    with open(paths.package_name_file, "w", encoding="utf-8", newline="") as out:
        out.write(f"{paths.package}\n")
    return 0


def main(argv: list[str]) -> int:
    args = package_parser(__doc__).parse_args(argv)
    return package_archive(configured_package(args.ab_cd))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
