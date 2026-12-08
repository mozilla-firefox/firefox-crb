#!/usr/bin/env python
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this file,
# You can obtain one at http://mozilla.org/MPL/2.0/.

import json
from unittest import mock

import mozunit
import pytest
from mozperfcommon import browsertime

PINNED_URL = "https://github.com/sitespeedio/browsertime/tarball/" + "a" * 40
OTHER_URL = "https://github.com/sitespeedio/browsertime/tarball/" + "b" * 40


def write_source(source_dir, url=PINNED_URL):
    source_dir.mkdir(parents=True, exist_ok=True)
    (source_dir / "package.json").write_text(
        json.dumps({"devDependencies": {"browsertime": url}})
    )


def write_installation(root, resolved=PINNED_URL, with_lock=True):
    package_dir = root / "node_modules" / "browsertime"
    browsertime.browsertime_js(root).parent.mkdir(parents=True)
    browsertime.browsertime_js(root).write_text("")
    browsertime.visualmetrics_py(root).parent.mkdir(parents=True)
    browsertime.visualmetrics_py(root).write_text("")
    package = {"version": "24.0.0"}
    if with_lock:
        (root / "node_modules" / ".package-lock.json").write_text(
            json.dumps({
                "packages": {"node_modules/browsertime": {"resolved": resolved}}
            })
        )
    else:
        package["_from"] = resolved
    (package_dir / "package.json").write_text(json.dumps(package))


def test_should_install_when_missing(tmp_path):
    write_source(tmp_path)
    assert browsertime.should_install(tmp_path, tmp_path)


@pytest.mark.parametrize("with_lock", [True, False])
def test_should_install_when_up_to_date(tmp_path, with_lock):
    write_source(tmp_path)
    write_installation(tmp_path, with_lock=with_lock)
    assert not browsertime.should_install(tmp_path, tmp_path)
    assert browsertime.installed_version(tmp_path) == ("24.0.0", PINNED_URL)


@pytest.mark.parametrize("resolved", [OTHER_URL, None])
def test_should_install_when_outdated(tmp_path, resolved):
    write_source(tmp_path)
    write_installation(tmp_path, resolved=resolved, with_lock=False)
    assert browsertime.should_install(tmp_path, tmp_path)


def test_set_upstream_url(tmp_path):
    write_source(tmp_path)
    browsertime.set_upstream_url(tmp_path / "package.json", OTHER_URL)
    body = json.loads((tmp_path / "package.json").read_text())
    assert body["devDependencies"]["browsertime"] == OTHER_URL


def test_set_upstream_url_bad(tmp_path):
    write_source(tmp_path)
    with pytest.raises(ValueError, match="does not end with"):
        browsertime.set_upstream_url(tmp_path / "package.json", "https://bad/url")
    body = json.loads((tmp_path / "package.json").read_text())
    assert body["devDependencies"]["browsertime"] == PINNED_URL


@pytest.mark.parametrize(
    "automation,update,no_optional",
    [(False, False, False), (True, False, True), (False, True, True)],
)
@mock.patch("mozbuild.nodeutil.check_node_executables_valid", return_value=True)
@mock.patch("mozbuild.nodeutil.package_setup", return_value=0)
def test_install(
    package_setup, _, tmp_path, monkeypatch, automation, update, no_optional
):
    if automation:
        monkeypatch.setenv("MOZ_AUTOMATION", "1")
    else:
        monkeypatch.delenv("MOZ_AUTOMATION", raising=False)

    browsertime.install(tmp_path, clobber=True, update=update)

    package_setup.assert_called_once_with(
        str(tmp_path),
        "browsertime",
        should_update=update,
        should_clobber=True,
        no_optional=no_optional,
    )


@mock.patch("mozbuild.nodeutil.check_node_executables_valid", return_value=True)
@mock.patch("mozbuild.nodeutil.package_setup", return_value=1)
def test_install_failure(_, __, tmp_path):
    with pytest.raises(browsertime.BrowsertimeInstallError, match="status 1"):
        browsertime.install(tmp_path)


@mock.patch("mozbuild.nodeutil.check_node_executables_valid", return_value=False)
@mock.patch("mozbuild.nodeutil.package_setup")
def test_install_without_node(package_setup, _, tmp_path):
    with pytest.raises(browsertime.BrowsertimeInstallError, match="node and npm"):
        browsertime.install(tmp_path)
    package_setup.assert_not_called()


@mock.patch.object(browsertime, "host_platform", return_value="linux64")
def test_install_ffmpeg(_, tmp_path):
    target = browsertime.ffmpeg_dir(tmp_path)

    def unpack(archive):
        (target / "bin").mkdir(parents=True)
        (target / "bin" / "ffmpeg").write_text("")
        (target / "bin" / "ffmpeg").chmod(0o644)

    with mock.patch(
        "mozbuild.artifact_cache.ArtifactCache.fetch", return_value="ffmpeg.tar.xz"
    ) as fetch, mock.patch("mozbuild.action.tooltool.unpack_file", side_effect=unpack):
        browsertime.install_ffmpeg(tmp_path)

    assert fetch.call_args[0][0].endswith(
        "/ffmpeg-master-latest-linux64-gpl-shared.tar.xz"
    )
    assert (target / "bin" / "ffmpeg").stat().st_mode & 0o100


@mock.patch.object(browsertime, "host_platform", return_value="linux64")
def test_install_ffmpeg_missing_directory(_, tmp_path):
    with mock.patch(
        "mozbuild.artifact_cache.ArtifactCache.fetch", return_value="ffmpeg.tar.xz"
    ), mock.patch("mozbuild.action.tooltool.unpack_file"):
        with pytest.raises(browsertime.BrowsertimeInstallError, match="ffmpeg"):
            browsertime.install_ffmpeg(tmp_path)


if __name__ == "__main__":
    mozunit.main()
