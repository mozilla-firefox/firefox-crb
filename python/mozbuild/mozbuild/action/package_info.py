# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Write the build information files automation uploads with the package."""

from __future__ import annotations

import shutil
import sys

import mozpack.path as mozpath

from mozbuild.action import informulate
from mozbuild.packaging import PackageOptions, configured_package, package_parser


def package_info(package: PackageOptions) -> int:
    paths = package.paths
    shutil.copyfile(mozpath.join(package.topobjdir, "mozinfo.json"), paths.mozinfo_file)

    argv = [
        paths.buildinfo_file,
        paths.buildhub_json,
        paths.buildid_info_txt_file,
        f"--ab-cd={package.ab_cd}",
    ]
    if package.android and not package.substs.get("MOZ_ANDROID_WITH_FENNEC"):
        argv.append("--no-download")
    else:
        argv += [
            f"--package={paths.package_file}",
            f"--installer={paths.installer_package or ''}",
        ]
    return informulate.main(argv)


def main(argv: list[str]) -> int:
    args = package_parser(__doc__).parse_args(argv)
    return package_info(configured_package(args.ab_cd))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
