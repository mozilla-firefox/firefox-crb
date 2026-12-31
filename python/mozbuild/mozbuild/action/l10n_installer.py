# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import argparse
import os
import sys

import buildconfig

from mozbuild.action.package_installer import windows_installer
from mozbuild.packaging import configured_package_paths


def main(argv):
    parser = argparse.ArgumentParser(
        description="Build the Windows installers of a repacked locale from its "
        "l10ngen staging directory."
    )
    parser.add_argument("--locale", required=True, help="The ab_cd locale code")
    args = parser.parse_args(argv)

    substs = buildconfig.substs
    paths = configured_package_paths(
        substs=substs,
        topobjdir=buildconfig.topobjdir,
        ab_cd=args.locale,
        environ=os.environ,
    )
    return windows_installer(
        substs=substs,
        topsrcdir=buildconfig.topsrcdir,
        topobjdir=buildconfig.topobjdir,
        paths=paths,
        automation=bool(substs.get("MOZ_AUTOMATION")),
        config_dir=f"l10ngen/{args.locale}",
    )


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
