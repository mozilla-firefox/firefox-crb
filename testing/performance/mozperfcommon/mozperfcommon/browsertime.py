# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this file,
# You can obtain one at http://mozilla.org/MPL/2.0/.

"""Install browsertime for the performance test harnesses.

The browsertime version is pinned in `tools/browsertime/package.json`. Raptor
installs it in `tools/browsertime`, and mozperftest in a copy of that directory.
"""

import json
import logging
import os
import platform
import re
import stat
import sys
from pathlib import Path

LOG = logging.getLogger("browsertime")

UPSTREAM_URL_RE = re.compile(r"/tarball/[a-f0-9]{40}$")

IS_APPLE_SILICON = sys.platform.startswith(
    "darwin"
) and platform.processor().startswith("arm")

# The ffmpeg archive for each host platform, and the directory it extracts to.
FFMPEG_RELEASE_URL = (
    "https://github.com/mozilla/perf-automation/releases/download/FFMPEG-v7.1"
)
FFMPEG_FETCHES = {
    "darwin": ("ffmpeg-7.1.zip", "ffmpeg-7.1"),
    "linux64": (
        "ffmpeg-master-latest-linux64-gpl-shared.tar.xz",
        "ffmpeg-master-latest-linux64-gpl-shared",
    ),
    "win64": (
        "ffmpeg-n7.1-latest-win64-gpl-shared-7.1.zip",
        "ffmpeg-n7.1-latest-win64-gpl-shared-7.1",
    ),
}


class BrowsertimeInstallError(Exception):
    """Raised when browsertime cannot be installed."""

    pass


def browsertime_js(root):
    """Return the path to `browsertime.js` in the installation at `root`."""
    # On Windows, `node_modules/.bin/browsertime.cmd` doesn't work when it is
    # given as an argument to our node binary, so run the script directly.
    return Path(root, "node_modules", "browsertime", "bin", "browsertime.js")


def visualmetrics_py(root):
    """Return the path to `visualmetrics-portable.py` in the installation at `root`."""
    return Path(
        root,
        "node_modules",
        "browsertime",
        "visualmetrics",
        "visualmetrics-portable.py",
    )


def installed_version(root):
    """Return the (version, resolved URL) of the browsertime installed at `root`."""
    package = json.loads(
        Path(root, "node_modules", "browsertime", "package.json").read_text()
    )
    lock_path = Path(root, "node_modules", ".package-lock.json")
    if not lock_path.exists():
        # Older versions of npm only add this metadata to package.json.
        return package["version"], package.get("_from")
    lock = json.loads(lock_path.read_text())
    return package["version"], lock["packages"]["node_modules/browsertime"]["resolved"]


def should_install(root, source_dir):
    """Return True if the browsertime at `root` is missing, or is not the
    version pinned in `source_dir`/package.json."""
    if not browsertime_js(root).exists() or not visualmetrics_py(root).exists():
        return True

    pinned = json.loads(Path(source_dir, "package.json").read_text())
    _, resolved = installed_version(root)
    return not resolved or not resolved.endswith(
        pinned["devDependencies"]["browsertime"]
    )


def set_upstream_url(package_json, url):
    """Pin browsertime in `package_json` to the GitHub tarball at `url`."""
    if not UPSTREAM_URL_RE.search(url):
        raise ValueError(
            f"New upstream URL does not end with /tarball/[a-f0-9]{{40}}: '{url}'"
        )

    LOG.info(f"Updating browsertime node module version in {package_json} to {url}")
    package_json = Path(package_json)
    body = json.loads(package_json.read_text())
    body["devDependencies"]["browsertime"] = url
    package_json.write_text(json.dumps(body, indent=2))


def install(root, clobber=False, update=False, node=None):
    """Install the browsertime node package from `root`/package.json in `root`.

    With `update`, the package-lock.json is regenerated. `node` is the node
    binary that runs browsertime.
    """
    from mozbuild.nodeutil import check_node_executables_valid, package_setup

    if not check_node_executables_valid():
        raise BrowsertimeInstallError("Cannot find a valid node and npm.")

    automation = "MOZ_AUTOMATION" in os.environ
    # The drivers come from toolchain tasks in CI.
    if automation:
        os.environ["CHROMEDRIVER_SKIP_DOWNLOAD"] = "true"
        os.environ["GECKODRIVER_SKIP_DOWNLOAD"] = "true"

    # On Apple silicon, some sitespeed.io dependencies look for node in the PATH
    # instead of the node that runs npm.
    if node is not None and IS_APPLE_SILICON:
        node_dir = str(Path(node).parent)
        if node_dir not in os.environ["PATH"].split(os.pathsep):
            os.environ["PATH"] += os.pathsep + node_dir

    LOG.info(f"Installing browsertime node module from {root}")
    status = package_setup(
        str(root),
        "browsertime",
        should_update=update,
        should_clobber=clobber,
        no_optional=update or automation,
    )
    if status:
        raise BrowsertimeInstallError(
            f"Failed to install browsertime in {root} (status {status})."
        )


def host_platform():
    if sys.maxsize > 2**32:
        if sys.platform.startswith("win"):
            return "win64"
        if sys.platform.startswith("linux"):
            return "linux64"
    if sys.platform.startswith("darwin"):
        return "darwin"
    raise ValueError(f"sys.platform is not yet supported: {sys.platform}")


def ffmpeg_dir(state_dir):
    """Return the directory that `install_ffmpeg` extracts ffmpeg to."""
    return Path(state_dir, "browsertime", FFMPEG_FETCHES[host_platform()][1])


def install_ffmpeg(state_dir, log=None):
    """Download ffmpeg and extract it in `state_dir`/browsertime.

    `log` is a mach-style logging callable for the download progress.
    """
    from mozbuild.action.tooltool import unpack_file
    from mozbuild.artifact_cache import ArtifactCache

    archive_name, _ = FFMPEG_FETCHES[host_platform()]
    cache = ArtifactCache(
        str(Path(state_dir, "cache", "browsertime")), log=log, skip_cache=False
    )
    archive = cache.fetch(f"{FFMPEG_RELEASE_URL}/{archive_name}")

    target = ffmpeg_dir(state_dir)
    target.parent.mkdir(parents=True, exist_ok=True)
    cwd = os.getcwd()
    try:
        os.chdir(target.parent)
        LOG.info(f"Unpacking {archive}")
        unpack_file(archive)
    finally:
        os.chdir(cwd)

    if not target.exists():
        raise BrowsertimeInstallError(f"Cannot find the extracted ffmpeg: {target}")

    # Some archives provide binaries without the executable bit set.
    for path in target.rglob("*"):
        path.chmod(path.stat().st_mode | stat.S_IEXEC)
