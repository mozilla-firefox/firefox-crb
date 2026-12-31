# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Build the language pack of the locale being packaged."""

from __future__ import annotations

import sys

import mozpack.path as mozpath

from mozbuild.action import l10n_merge, l10n_stage, package_langpack
from mozbuild.packaging import PackageOptions, configured_package, package_parser


def package_configured_langpack(package: PackageOptions) -> int:
    substs = package.substs
    topsrcdir = package.topsrcdir
    topobjdir = package.topobjdir
    paths = package.paths
    ab_cd = package.ab_cd
    l10n_base = substs["L10NBASEDIR"]
    locales_dir = substs["MOZ_PKG_LANGPACK_LOCALES_DIR"]
    merge_dir = mozpath.join(topobjdir, locales_dir, "merge-dir")

    if ab_cd == "en-US":
        metadata_dir = mozpath.join(topsrcdir, locales_dir, "en-US")
    else:
        if rc := l10n_merge.main([
            f"--locale={ab_cd}",
            f"--config={mozpath.join(topsrcdir, locales_dir, 'l10n.toml')}",
            f"--l10n-base={l10n_base}",
            f"--target={merge_dir}",
        ]):
            return rc
        metadata_dir = mozpath.join(merge_dir, ab_cd, mozpath.dirname(locales_dir))

    xpi_stage = paths.langpack_stage
    if rc := l10n_stage.main([
        f"--locale={ab_cd}",
        f"--manifest={mozpath.join(topobjdir, 'l10n-manifest.json')}",
        f"--merge-tree={mozpath.join(merge_dir, ab_cd)}",
        f"--dest={xpi_stage}",
        f"--topsrcdir={topsrcdir}",
        f"--topobjdir={topobjdir}",
    ]):
        return rc

    includes = [
        "chrome",
        "localization",
        *substs.get("MOZ_PKG_LANGPACK_SUBDIRS", []),
    ]
    return package_langpack.main([
        f"--locale={ab_cd}",
        f"--xpi-stage={xpi_stage}",
        f"--metadata={mozpath.join(metadata_dir, 'langpack-metadata.ftl')}",
        f"--output={paths.langpack_file}",
        f"--eid=langpack-{ab_cd}@{substs['MOZ_LANGPACK_EID_HOST']}",
        f"--app-version={substs['MOZ_APP_VERSION']}",
        f"--max-app-ver={substs['MOZ_APP_MAXVERSION']}",
        f"--app-name={substs['MOZ_APP_DISPLAYNAME']}",
        f"--l10n-basedir={l10n_base}",
        *[f"--include={include}" for include in includes],
    ])


def main(argv: list[str]) -> int:
    args = package_parser(__doc__).parse_args(argv)
    return package_configured_langpack(configured_package(args.ab_cd))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
