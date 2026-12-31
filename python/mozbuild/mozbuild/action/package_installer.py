# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Build the Windows installer of the application package."""

from __future__ import annotations

import os
import shlex
import sys
from pathlib import Path
from typing import Mapping

import mozpack.path as mozpath

from mozbuild.action import nsis_build
from mozbuild.packaging import (
    PackageOptions,
    PackagePaths,
    configured_package,
    installer_config_dir,
    package_parser,
    windows_installers,
)
from mozbuild.repackaging.installer import repackage_installer


def windows_installer(
    *,
    substs: Mapping[str, str],
    topsrcdir: str,
    topobjdir: str,
    paths: PackagePaths,
    automation: bool,
    config_dir: str = "instgen",
) -> int:
    app = substs["MOZ_BUILD_APP"]
    installer_srcdir = mozpath.join(topsrcdir, app, "installer", "windows")
    config_path = Path(topobjdir) / installer_config_dir(substs, config_dir)

    makensis = substs["MAKENSISU"]
    makensis_flags = shlex.split(substs.get("MAKENSISU_FLAGS", ""))
    buildid_header = Path(topobjdir) / "buildid.h"
    installers = windows_installers(substs, paths)
    for installer in installers:
        if rc := nsis_build.nsis_build(
            config_dir=config_path,
            nsi=installer.nsi,
            makensis=makensis,
            makensis_flags=makensis_flags,
            buildid_header=buildid_header,
            output=str(config_path / installer.setupexe),
        ):
            return rc

    # In automation, the installers are created by repackage tasks, from setup.exe
    # and the package, so don't spend time creating them in the build.
    if automation:
        return 0

    os.makedirs(paths.pkg_output_dir, exist_ok=True)
    for installer in installers:
        repackage_installer(
            topsrcdir=topsrcdir,
            tag=mozpath.join(installer_srcdir, installer.tag),
            setupexe=str(config_path / installer.setupexe),
            package=installer.package,
            output=installer.output,
            package_name=installer.package_name,
            sfx_stub=substs["NSIS_SFX_MODULE"],
            use_upx=bool(substs.get("NSIS_USE_UPX")),
        )
    return 0


def package_installer(package: PackageOptions) -> int:
    return windows_installer(
        substs=package.substs,
        topsrcdir=package.topsrcdir,
        topobjdir=package.topobjdir,
        paths=package.paths,
        automation=package.automation,
    )


def main(argv: list[str]) -> int:
    args = package_parser(__doc__).parse_args(argv)
    return package_installer(configured_package(args.ab_cd))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
