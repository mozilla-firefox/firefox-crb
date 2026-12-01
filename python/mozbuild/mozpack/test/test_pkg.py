# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import gzip
import os
import plistlib
import unittest
from pathlib import Path
from string import Template
from unittest.mock import patch

import mozunit

import mozpack.pkg
from mozpack.pkg import (
    create_bom,
    create_payload,
    create_pkg,
    create_scripts_archive,
    create_scripts_dir,
    get_app_info_plist,
    get_apple_template,
    get_helper_bundle_id,
    get_relative_glob_list,
    save_text_file,
    xar_package_folder,
)
from mozpack.test.test_files import TestWithTmpDir


class TestPkg(TestWithTmpDir):
    maxDiff = None

    class MockSubprocessRun:
        stderr = ""
        stdout = ""
        returncode = 0

        def __init__(self, returncode=0):
            self.returncode = returncode

    def _mk_test_file(self, name, mode=0o777):
        tool = Path(self.tmpdir) / f"{name}"
        tool.touch()
        tool.chmod(mode)
        return tool

    def test_get_apple_template(self):
        tmpl = get_apple_template("Distribution.template")
        assert type(tmpl) is Template

    def test_get_apple_template_not_file(self):
        with self.assertRaises(Exception):
            get_apple_template("tmpl-should-not-exist")

    def test_save_text_file(self):
        content = "Hello"
        destination = Path(self.tmpdir) / "test_save_text_file"
        save_text_file(content, destination)
        with destination.open("r") as file:
            assert content == file.read()

    def test_get_app_info_plist(self):
        app_path = Path(self.tmpdir) / "app"
        (app_path / "Contents").mkdir(parents=True)
        (app_path / "Contents/Info.plist").touch()
        data = {"foo": "bar"}
        with patch.object(mozpack.pkg.plistlib, "load", lambda x: data):
            assert data == get_app_info_plist(app_path)

    def test_get_app_info_plist_not_file(self):
        app_path = Path(self.tmpdir) / "app-does-not-exist"
        with self.assertRaises(Exception):
            get_app_info_plist(app_path)

    def _mock_payload(self, returncode):
        def _mock_run(*args, **kwargs):
            return self.MockSubprocessRun(returncode)

        return _mock_run

    def test_create_payload(self):
        destination = Path(self.tmpdir) / "mockPayload"
        with patch.object(mozpack.pkg.subprocess, "run", self._mock_payload(0)):
            create_payload(destination, Path(self.tmpdir), "cpio")

    def test_create_bom(self):
        bom_path = Path(self.tmpdir) / "Bom"
        bom_path.touch()
        root_path = Path(self.tmpdir)
        tool_path = Path(self.tmpdir) / "not-really-used-during-test"
        with patch.object(mozpack.pkg.subprocess, "check_call", lambda *x: None):
            create_bom(bom_path, root_path, tool_path)

    def get_relative_glob_list(self):
        source = Path(self.tmpdir)
        (source / "testfile").touch()
        glob = "*"
        assert len(get_relative_glob_list(source, glob)) == 1

    def test_xar_package_folder(self):
        source = Path(self.tmpdir)
        dest = source / "fakedestination"
        dest.touch()
        tool = source / "faketool"
        with patch.object(mozpack.pkg.subprocess, "check_call", lambda *x, **y: None):
            xar_package_folder(source, dest, tool)

    def test_xar_package_folder_not_absolute(self):
        source = Path("./some/relative/path")
        dest = Path("./some/other/relative/path")
        tool = source / "faketool"
        with patch.object(mozpack.pkg.subprocess, "check_call", lambda: None):
            with self.assertRaises(Exception):
                xar_package_folder(source, dest, tool)

    @unittest.skipIf(os.name == "nt", "POSIX file modes are not honored on Windows")
    def test_save_text_file_mode(self):
        destination = Path(self.tmpdir) / "test_save_text_file_mode"
        save_text_file("content", destination, mode=0o755)
        assert (destination.stat().st_mode & 0o777) == 0o755

    def test_get_helper_bundle_id_missing(self):
        assert get_helper_bundle_id({}) is None

    def test_get_helper_bundle_id_no_updater_entry(self):
        info = {"SMPrivilegedExecutables": {"a": "1", "b": "2"}}
        assert get_helper_bundle_id(info) is None

    def test_get_helper_bundle_id_selects_updater(self):
        # SMPrivilegedExecutables lists both the DMG install helper and the
        # updater helper; the ".updater" entry must be the one selected.
        info = {
            "SMPrivilegedExecutables": {
                "org.mozilla.dmgInstallHelper": "req1",
                "org.mozilla.firefox.updater": "req2",
            }
        }
        assert get_helper_bundle_id(info) == "org.mozilla.firefox.updater"

    def test_create_scripts_dir_renders_postinstall(self):
        scripts_root = Path(self.tmpdir) / "scripts"
        app_info = {"SMPrivilegedExecutables": {"org.mozilla.firefox.updater": "req"}}
        create_scripts_dir(scripts_root, app_info, "Firefox")
        postinstall = scripts_root / "postinstall"
        assert postinstall.is_file()
        # Executable bit set so the macOS Installer can run it. POSIX modes are
        # not honored on Windows, where this generation step never runs.
        if os.name != "nt":
            assert (postinstall.stat().st_mode & 0o111) != 0
        content = postinstall.read_text()
        # Build-time tokens are substituted.
        assert 'APP_NAME="Firefox"' in content
        assert 'HELPER_ID="org.mozilla.firefox.updater"' in content
        # Shell-time refs survive as literal shell syntax. This guards the
        # `$2` -> `$$2` and `${VAR}` escaping that Template.substitute is
        # sensitive to.
        assert 'APP_BUNDLE="$2/${APP_NAME}.app"' in content
        # The launchd plist is copied from the file generated next to it.
        assert 'cp -f "${DAEMON_SRC}" "${DAEMON_DEST}"' in content
        with (scripts_root / "org.mozilla.firefox.updater.plist").open("rb") as f:
            plist = plistlib.load(f)
        assert plist["Label"] == "org.mozilla.firefox.updater"
        assert list(plist["MachServices"]) == ["org.mozilla.firefox.updater"]
        # The free-standing launchd plist must name the executable to launch.
        assert plist["Program"] == (
            "/Library/PrivilegedHelperTools/org.mozilla.firefox.updater"
        )
        # The other keys come from the plist that SMJobBless installs.
        assert plist["ExitTimeOut"] == 60
        assert plist["StartInterval"] == 86400
        # The helper and its plist must be installed root-owned and
        # non-writable. These lines are the local privilege-escalation surface,
        # so pin them here: a future edit that drops or weakens them must fail.
        assert 'chown root:wheel "${HELPER_DEST}"' in content
        assert 'chmod 0555 "${HELPER_DEST}"' in content
        assert 'chown root:wheel "${DAEMON_DEST}"' in content
        assert 'chmod 0644 "${DAEMON_DEST}"' in content
        # A failed install must not leave a helper binary behind: the updater
        # takes its presence to mean launchd can start the helper and skips
        # SMJobBless, so a binary without a loaded daemon would break updates
        # until the next reboot loads the plist.
        assert 'rm -f "${HELPER_DEST}" "${DAEMON_DEST}"' in content
        # No unsubstituted build-time tokens remain.
        assert "${app_name}" not in content
        assert "${helper_id}" not in content

    def test_create_scripts_dir_no_helper(self):
        scripts_root = Path(self.tmpdir) / "scripts_no_helper"
        # An app without SMPrivilegedExecutables still gets a postinstall (with
        # an empty helper id) that no-ops at runtime when the binary is absent.
        create_scripts_dir(scripts_root, {}, "Firefox")
        postinstall = scripts_root / "postinstall"
        assert postinstall.is_file()
        # The empty helper id is what makes the script a runtime no-op (the
        # helper binary path collapses to a directory the -f guard rejects).
        assert 'HELPER_ID=""' in postinstall.read_text()
        assert list(scripts_root.glob("*.plist")) == []

    def test_create_scripts_archive(self):
        def mock_run(*args, stdout=None, **kwargs):
            stdout.write(b"cpio archive")
            return self.MockSubprocessRun(0)

        destination = Path(self.tmpdir) / "Scripts"
        with patch.object(mozpack.pkg.subprocess, "run", mock_run):
            create_scripts_archive(destination, Path(self.tmpdir), "cpio")
        # Like pkgbuild's Scripts archive: a gzip-compressed cpio archive.
        with gzip.open(destination, "rb") as f:
            assert f.read() == b"cpio archive"

    def test_create_pkg(self):
        def noop(*x, **y):
            pass

        def mock_get_app_info_plist(*args):
            return {"CFBundleShortVersionString": "1.0.0"}

        def mock_get_apple_template(*args):
            return Template("fake template")

        source = Path(self.tmpdir) / "FakeApp.app"
        source.mkdir()
        output = Path(self.tmpdir) / "output.pkg"
        fake_tool = Path(self.tmpdir) / "faketool"
        with patch.multiple(
            mozpack.pkg,
            get_app_info_plist=mock_get_app_info_plist,
            get_apple_template=mock_get_apple_template,
            save_text_file=noop,
            create_payload=noop,
            create_scripts_archive=noop,
            create_bom=noop,
            xar_package_folder=noop,
        ):
            create_pkg(source, output, fake_tool, fake_tool, fake_tool)


if __name__ == "__main__":
    mozunit.main()
