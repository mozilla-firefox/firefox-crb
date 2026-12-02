#!/usr/bin/env python
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import io
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
from unittest import mock
from unittest.mock import patch

import buildconfig
import mozpack.path as mozpath
import mozunit
import symbolstore
from mozpack.manifests import InstallManifest
from symbolstore import realpath

# The hg command GetRepoInfoFromHg uses to learn a checkout's own revision and the
# git commit it corresponds to, when the environment did not describe it.
HG_PARENT = ("parents", "-T", "{node}\n{extras.git_commit}")
# The hg commands it uses to fill in whichever of MOZ_SOURCE_CHANGESET and
# MOZ_SOURCE_REPO the environment left unset, before probing the revision.
HG_NODE = ("parents", "-T", "{node}")
HG_ROOT = ("showconfig", "paths.default")


def hg_git_commit(rev):
    """The hg command that probes |rev| for its git commit."""
    return ("log", "-r", rev, "-T", "{extras.git_commit}")


def split_hg_command(args):
    """Split the |args| of a read_output call running hg into (srcdir, hg args)."""
    if args[:2] != ("hg", "-R"):
        raise AssertionError(f"unexpected command {args!r}")
    return args[2], tuple(args[3:])


# Some simple functions to mock out files that the platform-specific dumpers will accept.
# dump_syms itself will not be run (we mock that call out), but we can't override
# the ShouldProcessFile method since we actually want to test that.


def write_elf(filename):
    open(filename, "wb").write(
        struct.pack("<7B45x", 0x7F, ord("E"), ord("L"), ord("F"), 1, 1, 1)
    )


def write_macho(filename):
    open(filename, "wb").write(struct.pack("<I28x", 0xFEEDFACE))


def write_dll(filename):
    open(filename, "w").write("aaa")
    # write out a fake PDB too
    open(os.path.splitext(filename)[0] + ".pdb", "w").write("aaa")


def target_platform():
    return buildconfig.substs["OS_TARGET"]


def host_platform():
    return buildconfig.substs["HOST_OS_ARCH"]


writer = {
    "WINNT": write_dll,
    "Linux": write_elf,
    "Sunos5": write_elf,
    "Darwin": write_macho,
}[target_platform()]
extension = {"WINNT": ".dll", "Linux": ".so", "Sunos5": ".so", "Darwin": ".dylib"}[
    target_platform()
]
file_output = [
    {"WINNT": "bogus data", "Linux": "ELF executable", "Darwin": "Mach-O executable"}[
        target_platform()
    ]
]


def add_extension(files):
    return [f + extension for f in files]


class HelperMixin:
    """
    Test that passing filenames to exclude from processing works.
    """

    def setUp(self):
        self.test_dir = tempfile.mkdtemp()
        if not self.test_dir.endswith(os.sep):
            self.test_dir += os.sep
        symbolstore.srcdirRepoInfo = {}
        symbolstore.vcsFileInfoCache = {}
        self.clear_buildconfig_caches()

        # Remove environment variables that can influence tests.
        for e in ("MOZ_SOURCE_CHANGESET", "MOZ_SOURCE_REPO", "GECKO_HEAD_REV"):
            try:
                del os.environ[e]
            except KeyError:
                pass

    def tearDown(self):
        shutil.rmtree(self.test_dir)
        symbolstore.srcdirRepoInfo = {}
        symbolstore.vcsFileInfoCache = {}
        self.clear_buildconfig_caches()

    def clear_buildconfig_caches(self):
        """Drop values memoized from buildconfig, which tests patch."""
        symbolstore.build_has_comm_sources.cache_clear()
        symbolstore.get_hg_github_mirrors.cache_clear()
        symbolstore.get_github_srcsrv_targets.cache_clear()

    def make_dirs(self, f):
        d = os.path.dirname(f)
        if d and not os.path.exists(d):
            os.makedirs(d)

    def make_file(self, path):
        self.make_dirs(path)
        with open(path, "wb"):
            pass

    def add_test_files(self, files):
        for f in files:
            f = os.path.join(self.test_dir, f)
            self.make_dirs(f)
            writer(f)


def mock_dump_syms(module_id, filename, extra=[]):
    return (
        ["MODULE os x86 %s %s" % (module_id, filename)]
        + extra
        + ["FILE 0 foo.c", "PUBLIC xyz 123"]
    )


class TestCopyDebug(HelperMixin, unittest.TestCase):
    def setUp(self):
        HelperMixin.setUp(self)
        self.symbol_dir = tempfile.mkdtemp()
        self.mock_call = patch("subprocess.call").start()
        self.stdouts = []
        self.mock_popen = patch("subprocess.Popen").start()
        stdout_iter = self.next_mock_stdout()

        def next_popen(*args, **kwargs):
            m = mock.MagicMock()
            # Get the iterators over whatever output was provided.
            stdout_ = next(stdout_iter)
            # Eager evaluation for communicate(), below.
            stdout_ = list(stdout_)
            # stdout is really an iterator, so back to iterators we go.
            m.stdout = iter(stdout_)
            m.wait.return_value = 0
            # communicate returns the full text of stdout and stderr.
            m.communicate.return_value = ("\n".join(stdout_), "")
            return m

        self.mock_popen.side_effect = next_popen
        shutil.rmtree = patch("shutil.rmtree").start()

    def tearDown(self):
        HelperMixin.tearDown(self)
        patch.stopall()
        shutil.rmtree(self.symbol_dir)

    def next_mock_stdout(self):
        if not self.stdouts:
            yield iter([])
        for s in self.stdouts:
            yield iter(s)

    def test_copy_debug_universal(self):
        """
        Test that dumping symbols for multiple architectures only copies debug symbols once
        per file.
        """
        copied = []

        def mock_copy_debug(filename, debug_file, guid, code_file, code_id):
            copied.append(
                filename[len(self.symbol_dir) :]
                if filename.startswith(self.symbol_dir)
                else filename
            )

        self.add_test_files(add_extension(["foo"]))
        # Windows doesn't call file(1) to figure out if the file should be processed.
        if target_platform() != "WINNT":
            self.stdouts.append(file_output)
        self.stdouts.append(mock_dump_syms("X" * 33, add_extension(["foo"])[0]))
        self.stdouts.append(mock_dump_syms("Y" * 33, add_extension(["foo"])[0]))

        def mock_dsymutil(args, **kwargs):
            filename = args[-1]
            os.makedirs(filename + ".dSYM")
            return 0

        self.mock_call.side_effect = mock_dsymutil
        d = symbolstore.GetPlatformSpecificDumper(
            dump_syms="dump_syms",
            symbol_path=self.symbol_dir,
            copy_debug=True,
            archs="abc xyz",
        )
        d.CopyDebug = mock_copy_debug
        d.Process(os.path.join(self.test_dir, add_extension(["foo"])[0]))
        self.assertEqual(1, len(copied))

    def test_copy_debug_copies_binaries(self):
        """
        Test that CopyDebug copies binaries as well on Windows.
        """
        test_file = os.path.join(self.test_dir, "foo.dll")
        write_dll(test_file)
        code_file = "foo.dll"
        code_id = "abc123"
        self.stdouts.append(
            mock_dump_syms(
                "X" * 33, "foo.pdb", ["INFO CODE_ID %s %s" % (code_id, code_file)]
            )
        )

        def mock_compress(args, **kwargs):
            filename = args[-1]
            open(filename, "w").write("stuff")
            return 0

        self.mock_call.side_effect = mock_compress
        d = symbolstore.Dumper_Win32(
            dump_syms="dump_syms", symbol_path=self.symbol_dir, copy_debug=True
        )
        d.Process(test_file)
        self.assertTrue(
            os.path.isfile(os.path.join(self.symbol_dir, code_file, code_id, code_file))
        )


class TestCleanRepoRoot(unittest.TestCase):
    def testCleanRepoRoot(self):
        for root, expected in [
            (
                "https://hg.mozilla.org/mozilla-central",
                "hg.mozilla.org/mozilla-central",
            ),
            (
                "https://hg.mozilla.org/comm-central/",
                "hg.mozilla.org/comm-central",
            ),
            ("svn+ssh://user@foo.com/bar", "foo.com/bar"),
            ("svn+ssh://user:pass@foo.com/bar", "foo.com/bar"),
            (
                "https://github.com/mozilla-firefox/firefox",
                "github.com/mozilla-firefox/firefox",
            ),
            (
                "https://github.com/thunderbird/thunderbird-desktop",
                "github.com/thunderbird/thunderbird-desktop",
            ),
            (
                "ssh://git@github.com/mozilla-firefox/firefox.git",
                "github.com/mozilla-firefox/firefox",
            ),
            (
                "git@github.com:mozilla-firefox/firefox.git",
                "github.com/mozilla-firefox/firefox",
            ),
            (
                "git@github.com:thunderbird/thunderbird-desktop.git",
                "github.com/thunderbird/thunderbird-desktop",
            ),
            (
                "git@github.com:/mozilla-firefox/firefox/",
                "github.com/mozilla-firefox/firefox",
            ),
            ("/local/path/to/repo", None),
            ("", None),
            (None, None),
        ]:
            with self.subTest(root=root):
                self.assertEqual(expected, symbolstore.clean_repo_root(root))


class TestGetVCSFilename(HelperMixin, unittest.TestCase):
    def setUp(self):
        HelperMixin.setUp(self)

    def tearDown(self):
        HelperMixin.tearDown(self)

    @patch("subprocess.Popen")
    def testVCSFilenameHg(self, mock_Popen):
        # mock calls to `hg parent` and `hg showconfig paths.default`
        # hg prints no git commit for this revision
        mock_Popen.return_value.returncode = 0
        mock_communicate = mock_Popen.return_value.communicate
        mock_communicate.side_effect = [
            ("abcd1234", ""),
            ("http://example.com/repo", ""),
            ("", ""),
        ]
        os.mkdir(os.path.join(self.test_dir, ".hg"))
        filename = os.path.join(self.test_dir, "foo.c")
        self.assertEqual(
            "hg:example.com/repo:foo.c:abcd1234",
            symbolstore.GetVCSFilename(filename, [self.test_dir])[0],
        )

    @patch("subprocess.Popen")
    def testVCSFilenameHgMultiple(self, mock_Popen):
        # mock calls to `hg parent` and `hg showconfig paths.default`
        mock_Popen.return_value.returncode = 0
        mock_communicate = mock_Popen.return_value.communicate
        mock_communicate.side_effect = [
            ("abcd1234", ""),
            ("http://example.com/repo", ""),
            ("", ""),
            ("0987ffff", ""),
            ("http://example.com/other", ""),
            ("", ""),
        ]
        srcdir1 = os.path.join(self.test_dir, "one")
        srcdir2 = os.path.join(self.test_dir, "two")
        os.makedirs(os.path.join(srcdir1, ".hg"))
        os.makedirs(os.path.join(srcdir2, ".hg"))
        filename1 = os.path.join(srcdir1, "foo.c")
        filename2 = os.path.join(srcdir2, "bar.c")
        self.assertEqual(
            "hg:example.com/repo:foo.c:abcd1234",
            symbolstore.GetVCSFilename(filename1, [srcdir1, srcdir2])[0],
        )
        self.assertEqual(
            "hg:example.com/other:bar.c:0987ffff",
            symbolstore.GetVCSFilename(filename2, [srcdir1, srcdir2])[0],
        )

    def testVCSFilenameEnv(self):
        # repo URL and changeset read from environment variables if defined.
        os.environ["MOZ_SOURCE_REPO"] = "https://somewhere.com/repo"
        os.environ["MOZ_SOURCE_CHANGESET"] = "abcdef0123456"
        os.mkdir(os.path.join(self.test_dir, ".hg"))
        filename = os.path.join(self.test_dir, "foo.c")
        self.assertEqual(
            "hg:somewhere.com/repo:foo.c:abcdef0123456",
            symbolstore.GetVCSFilename(filename, [self.test_dir])[0],
        )

    @patch("subprocess.Popen")
    def testVCSFilenameGit(self, mock_Popen):
        mock_Popen.return_value.returncode = 0
        mock_Popen.return_value.communicate.side_effect = [
            ("abcd1234\n", ""),
            ("https://github.com/mozilla-firefox/firefox\n", ""),
        ]
        os.mkdir(os.path.join(self.test_dir, ".git"))
        filename = os.path.join(self.test_dir, "foo.c")
        self.assertEqual(
            "git:github.com/mozilla-firefox/firefox:foo.c:abcd1234",
            symbolstore.GetVCSFilename(filename, [self.test_dir])[0],
        )
        self.assertEqual(
            [
                ["git", "-C", self.test_dir, "rev-parse", "HEAD"],
                ["git", "-C", self.test_dir, "remote", "get-url", "origin"],
            ],
            [list(c.kwargs["args"]) for c in mock_Popen.call_args_list],
        )

    @patch("subprocess.Popen")
    def testVCSFilenameGitTBird(self, mock_Popen):
        mock_Popen.return_value.returncode = 0
        mock_Popen.return_value.communicate.side_effect = [
            ("abcd1234\n", ""),
            ("https://github.com/thunderbird/thunderbird-desktop\n", ""),
        ]
        os.mkdir(os.path.join(self.test_dir, ".git"))
        filename = os.path.join(self.test_dir, "foo.c")
        self.assertEqual(
            "git:github.com/thunderbird/thunderbird-desktop:foo.c:abcd1234",
            symbolstore.GetVCSFilename(filename, [self.test_dir])[0],
        )
        self.assertEqual(
            [
                ["git", "-C", self.test_dir, "rev-parse", "HEAD"],
                ["git", "-C", self.test_dir, "remote", "get-url", "origin"],
            ],
            [list(c.kwargs["args"]) for c in mock_Popen.call_args_list],
        )

    @patch("subprocess.Popen")
    def testVCSFilenameGitScp(self, mock_Popen):
        mock_Popen.return_value.returncode = 0
        mock_Popen.return_value.communicate.side_effect = [
            ("abcd1234\n", ""),
            ("git@github.com:mozilla-firefox/firefox.git", ""),
        ]
        os.mkdir(os.path.join(self.test_dir, ".git"))
        filename = os.path.join(self.test_dir, "bar.c")
        self.assertEqual(
            "git:github.com/mozilla-firefox/firefox:bar.c:abcd1234",
            symbolstore.GetVCSFilename(filename, [self.test_dir])[0],
        )
        self.assertEqual(
            [
                ["git", "-C", self.test_dir, "rev-parse", "HEAD"],
                ["git", "-C", self.test_dir, "remote", "get-url", "origin"],
            ],
            [list(c.kwargs["args"]) for c in mock_Popen.call_args_list],
        )

    @patch("subprocess.Popen")
    def testVCSFilenameGitWorktree(self, mock_Popen):
        mock_Popen.return_value.returncode = 0
        mock_Popen.return_value.communicate.side_effect = [
            ("abcd1234\n", ""),
            ("https://github.com/mozilla-firefox/firefox\n", ""),
        ]

        with open(os.path.join(self.test_dir, ".git"), "w") as fh:
            fh.write("gitdir: /path/to/main/.git/worktrees/foo\n")
        filename = os.path.join(self.test_dir, "foo.c")
        self.assertEqual(
            "git:github.com/mozilla-firefox/firefox:foo.c:abcd1234",
            symbolstore.GetVCSFilename(filename, [self.test_dir])[0],
        )

    @patch("subprocess.Popen")
    def testVCSFilenameGitEnv(self, mock_Popen):
        mock_Popen.return_value.returncode = 128
        mock_Popen.return_value.communicate.return_value = ("", "")
        os.environ["GECKO_HEAD_REV"] = "abcdef0123456"
        os.mkdir(os.path.join(self.test_dir, ".git"))
        filename = os.path.join(self.test_dir, "foo.c")
        self.assertEqual(
            "git:github.com/mozilla-firefox/firefox:foo.c:abcdef0123456",
            symbolstore.GetVCSFilename(filename, [self.test_dir])[0],
        )

    @patch("subprocess.Popen")
    def testVCSFilenameGitUnparseableRemote(self, mock_Popen):
        # A remote with no host to link to, such as a git-cinnabar or local
        # path remote, falls back to the Firefox repository.
        for remote in ("hg::https://hg.mozilla.org/mozilla-unified", "/src/firefox"):
            with self.subTest(remote=remote):
                symbolstore.Dumper.srcdirRepoInfo = {}
                symbolstore.vcsFileInfoCache = {}
                mock_Popen.return_value.returncode = 0
                mock_Popen.return_value.communicate.side_effect = [
                    ("abcd1234\n", ""),
                    (remote + "\n", ""),
                ]
                os.makedirs(os.path.join(self.test_dir, ".git"), exist_ok=True)
                filename = os.path.join(self.test_dir, "foo.c")
                self.assertEqual(
                    "git:github.com/mozilla-firefox/firefox:foo.c:abcd1234",
                    symbolstore.GetVCSFilename(filename, [self.test_dir])[0],
                )

    def testVCSFilenameUnknown(self):
        filename = os.path.join(self.test_dir, "foo.c")
        self.assertEqual(
            filename,
            symbolstore.GetVCSFilename(filename, [self.test_dir])[0],
        )

    @patch("subprocess.Popen")
    def testReadOutputStderr(self, mock_Popen):
        # hg's diagnostics reach stderr for an ordinary failure, but a quiet
        # probe swallows them
        mock_Popen.return_value.returncode = 255
        mock_Popen.return_value.communicate.return_value = (
            "",
            "abort: unknown revision 'abcdef0123456'\n",
        )
        with patch("sys.stderr", new_callable=io.StringIO) as stderr:
            self.assertIsNone(
                symbolstore.read_output(
                    "hg", "-R", self.test_dir, "log", "-r", "abcdef0123456"
                )
            )
            self.assertIn("abort: unknown revision", stderr.getvalue())
        with patch("sys.stderr", new_callable=io.StringIO) as stderr:
            self.assertIsNone(
                symbolstore.read_output(
                    "hg", "-R", self.test_dir, "log", "-r", "abcdef0123456", quiet=True
                )
            )
            self.assertEqual("", stderr.getvalue())

    @patch("subprocess.Popen")
    def testReadOutputMissingHg(self, mock_Popen):
        # Without hg at all there is nothing to learn from any srcdir; that
        # is reported once per command unless the caller asked for quiet.
        mock_Popen.side_effect = FileNotFoundError("hg")
        with patch("sys.stderr", new_callable=io.StringIO) as stderr:
            self.assertIsNone(
                symbolstore.read_output("hg", "-R", self.test_dir, "parent")
            )
            self.assertIn("Failed to run hg", stderr.getvalue())
        with patch("sys.stderr", new_callable=io.StringIO) as stderr:
            self.assertIsNone(
                symbolstore.read_output("hg", "-R", self.test_dir, "parent", quiet=True)
            )
            self.assertEqual("", stderr.getvalue())

    @patch("symbolstore.read_output")
    def testVCSFilenameEnvHgUnhelpful(self, mock_read_output):
        # hg may be unable to say anything about a srcdir -- it may not be
        # installed, or the directory may not be a usable clone. The
        # environment is the only source of repo info left, so it has to
        # survive even though the revision could not be confirmed to be here.
        os.environ["MOZ_SOURCE_REPO"] = "https://somewhere.com/repo"
        os.environ["MOZ_SOURCE_CHANGESET"] = "abcdef0123456"
        os.mkdir(os.path.join(self.test_dir, ".hg"))
        mock_read_output.return_value = None
        filename = os.path.join(self.test_dir, "foo.c")
        self.assertEqual(
            "hg:somewhere.com/repo:foo.c:abcdef0123456",
            symbolstore.GetVCSFilename(filename, [self.test_dir])[0],
        )

    @patch("symbolstore.read_output")
    def testVCSFilenameEnvOtherRepo(self, mock_read_output):
        # MOZ_SOURCE_REPO/MOZ_SOURCE_CHANGESET describe the repository a build
        # was triggered from. A Thunderbird build has both a gecko and a comm
        # checkout, but only comm is described by env.
        os.environ["MOZ_SOURCE_REPO"] = "https://hg.mozilla.org/comm-central"
        os.environ["MOZ_SOURCE_CHANGESET"] = "abcdef0123456"
        os.mkdir(os.path.join(self.test_dir, ".hg"))

        def read_output(*args, quiet=False):
            path, args = split_hg_command(args)
            if args[:2] == ("log", "-r") and args[2] == "abcdef0123456":
                # The comm revision is not part of this checkout, which is
                # expected and must not be reported as an hg error.
                self.assertTrue(quiet)
                return None
            self.assertFalse(quiet)
            if args == HG_PARENT:
                return "0987ffff"
            if args == ("showconfig", "paths.default"):
                return "https://example.com/gecko"
            raise AssertionError(f"unexpected hg command {args!r}")

        mock_read_output.side_effect = read_output
        filename = os.path.join(self.test_dir, "foo.c")
        self.assertEqual(
            "hg:example.com/gecko:foo.c:0987ffff",
            symbolstore.GetVCSFilename(filename, [self.test_dir])[0],
        )

    @patch.dict("buildconfig.substs._dict", {"MOZ_THUNDERBIRD": "1"})
    @patch("symbolstore.read_output")
    def testVCSFilenameGitHubMirror(self, mock_read_output):
        # A checkout of a repo that is mirrored from GitHub is linked to that primary
        os.mkdir(os.path.join(self.test_dir, ".hg"))

        def read_output(*args, quiet=False):
            path, args = split_hg_command(args)
            if args == HG_NODE:
                return "abcd1234"
            if args == hg_git_commit("abcd1234"):
                return "0123456789abcdef"
            if args == HG_ROOT:
                return "https://hg.mozilla.org/comm-central"
            raise AssertionError(f"unexpected hg command {args!r}")

        mock_read_output.side_effect = read_output
        filename = os.path.join(self.test_dir, "foo.c")
        self.assertEqual(
            "git:github.com/thunderbird/thunderbird-desktop:foo.c:0123456789abcdef",
            symbolstore.GetVCSFilename(filename, [self.test_dir])[0],
        )

    @patch("symbolstore.read_output")
    def testVCSFilenameGitHubMirrorWithoutGitCommit(self, mock_read_output):
        # A mirrored repository whose revision carries no git_commit extra
        # keeps an hg link: there is no GitHub commit to point at.
        os.mkdir(os.path.join(self.test_dir, ".hg"))

        def read_output(*args, quiet=False):
            path, args = split_hg_command(args)
            if args == HG_NODE:
                return "abcd1234"
            if args == hg_git_commit("abcd1234"):
                return ""
            if args == HG_ROOT:
                return "https://hg.mozilla.org/mozilla-central"
            raise AssertionError(f"unexpected hg command {args!r}")

        mock_read_output.side_effect = read_output
        filename = os.path.join(self.test_dir, "foo.c")
        self.assertEqual(
            "hg:hg.mozilla.org/mozilla-central:foo.c:abcd1234",
            symbolstore.GetVCSFilename(filename, [self.test_dir])[0],
        )

    @patch.dict("buildconfig.substs._dict", {"MOZ_THUNDERBIRD": "1"})
    @patch("symbolstore.read_output")
    def testVCSFilenameThunderbird(self, mock_read_output):
        # A Thunderbird build has a comm checkout nested in a gecko one, and
        # MOZ_SOURCE_REPO/MOZ_SOURCE_CHANGESET only describe comm. Each srcdir
        # must still be attributed to its own repository and revision.
        os.environ["MOZ_SOURCE_REPO"] = "https://hg.mozilla.org/comm-central"
        os.environ["MOZ_SOURCE_CHANGESET"] = "51fc2b250dec"
        gecko = os.path.join(self.test_dir, "gecko")
        comm = os.path.join(gecko, "comm")
        os.makedirs(os.path.join(gecko, ".hg"))
        os.makedirs(os.path.join(comm, ".hg"))

        def read_output(*args, quiet=False):
            path, args = split_hg_command(args)
            if args[:2] == ("log", "-r") and args[2] == "51fc2b250dec":
                # The comm revision only resolves in the comm checkout.
                self.assertTrue(quiet)
                return "b262185aeba1" if path == comm else None
            # Asking a checkout about itself must never fail, so any hg error
            # there is worth hearing about.
            self.assertFalse(quiet)
            if args == HG_PARENT:
                return "a67204f81b8d\nff8aa8f68575"
            if args == ("showconfig", "paths.default"):
                return "https://hg.mozilla.org/mozilla-central"
            raise AssertionError(f"unexpected hg command {args!r}")

        mock_read_output.side_effect = read_output
        srcdirs = [comm, gecko]
        self.assertEqual(
            "git:github.com/thunderbird/thunderbird-desktop:mail/foo.c:b262185aeba1",
            symbolstore.GetVCSFilename(os.path.join(comm, "mail", "foo.c"), srcdirs)[0],
        )
        self.assertEqual(
            "git:github.com/mozilla-firefox/firefox:toolkit/bar.c:ff8aa8f68575",
            symbolstore.GetVCSFilename(
                os.path.join(gecko, "toolkit", "bar.c"), srcdirs
            )[0],
        )

    @patch.dict("buildconfig.substs._dict", {"MOZ_THUNDERBIRD": None})
    @patch("symbolstore.read_output")
    def testVCSFilenameCommIgnoredByFirefox(self, mock_read_output):
        # A Firefox build has no comm sources, so it must never point at
        # Thunderbird's repository even if handed a comm checkout.
        self.assertNotIn(
            symbolstore.THUNDERBIRD_GITHUB, symbolstore.get_github_srcsrv_targets()
        )
        os.mkdir(os.path.join(self.test_dir, ".hg"))

        def read_output(*args, quiet=False):
            path, args = split_hg_command(args)
            if args == HG_NODE:
                return "abcd1234"
            if args == hg_git_commit("abcd1234"):
                return "0123456789abcdef"
            if args == HG_ROOT:
                return "https://hg.mozilla.org/comm-central"
            raise AssertionError(f"unexpected hg command {args!r}")

        mock_read_output.side_effect = read_output
        filename = os.path.join(self.test_dir, "foo.c")
        self.assertEqual(
            "hg:hg.mozilla.org/comm-central:foo.c:abcd1234",
            symbolstore.GetVCSFilename(filename, [self.test_dir])[0],
        )

    @patch("symbolstore.read_output")
    def testVCSFilenameNoGitHubMirror(self, mock_read_output):
        # A repository with no known GitHub mirror keeps hg links even when the
        # revision carries a git commit.
        os.mkdir(os.path.join(self.test_dir, ".hg"))

        def read_output(*args, quiet=False):
            path, args = split_hg_command(args)
            if args == HG_NODE:
                return "abcd1234"
            if args == hg_git_commit("abcd1234"):
                return "0123456789abcdef"
            if args == HG_ROOT:
                return "https://hg.mozilla.org/try"
            raise AssertionError(f"unexpected hg command {args!r}")

        mock_read_output.side_effect = read_output
        filename = os.path.join(self.test_dir, "foo.c")
        self.assertEqual(
            "hg:hg.mozilla.org/try:foo.c:abcd1234",
            symbolstore.GetVCSFilename(filename, [self.test_dir])[0],
        )


# SHA-512 of a zero-byte file
EMPTY_SHA512 = (
    "cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff"
)
EMPTY_SHA512 += "8318d2877eec2f63b931bd47417a81a538327af927da3e"


class TestGeneratedFilePath(HelperMixin, unittest.TestCase):
    def setUp(self):
        HelperMixin.setUp(self)

    def tearDown(self):
        HelperMixin.tearDown(self)

    def test_generated_file_path(self):
        # Make an empty generated file
        g = os.path.join(self.test_dir, "generated")
        rel_path = "a/b/generated"
        with open(g, "wb"):
            pass
        expected = f"s3:bucket:{EMPTY_SHA512}/{rel_path}:"
        self.assertEqual(
            expected, symbolstore.get_generated_file_s3_path(g, rel_path, "bucket")
        )


if host_platform() == "WINNT":

    class TestRealpath(HelperMixin, unittest.TestCase):
        def test_realpath(self):
            # self.test_dir is going to be 8.3 paths...
            junk = os.path.join(self.test_dir, "x")
            with open(junk, "w") as o:
                o.write("x")
            fixed_dir = os.path.dirname(realpath(junk))
            files = [
                "one\\two.c",
                "three\\Four.d",
                "Five\\Six.e",
                "seven\\Eight\\nine.F",
            ]
            for rel_path in files:
                full_path = os.path.normpath(os.path.join(self.test_dir, rel_path))
                self.make_dirs(full_path)
                with open(full_path, "w") as o:
                    o.write("x")
                fixed_path = realpath(full_path.lower())
                fixed_path = os.path.relpath(fixed_path, fixed_dir)
                self.assertEqual(rel_path, fixed_path)


if target_platform() == "WINNT":

    class TestSourceServer(HelperMixin, unittest.TestCase):
        @patch("subprocess.call")
        @patch("subprocess.Popen")
        @patch.dict("buildconfig.substs._dict", {"PDBSTR": "pdbstr"})
        def test_HGSERVER(self, mock_Popen, mock_call):
            """
            Test that HGSERVER gets set correctly in the source server index.
            """
            symbolpath = os.path.join(self.test_dir, "symbols")
            os.makedirs(symbolpath)
            srcdir = os.path.join(self.test_dir, "srcdir")
            os.makedirs(os.path.join(srcdir, ".hg"))
            sourcefile = os.path.join(srcdir, "foo.c")
            test_files = add_extension(["foo"])
            self.add_test_files(test_files)
            # mock calls to `dump_syms`, `hg parents`, `hg showconfig
            # paths.default` and the `hg log` probe for a git commit
            mock_Popen.return_value.stdout = iter([
                "MODULE os x86 %s %s" % ("X" * 33, test_files[0]),
                "FILE 0 %s" % sourcefile,
                "PUBLIC xyz 123",
            ])
            mock_Popen.return_value.wait.return_value = 0
            mock_Popen.return_value.returncode = 0
            mock_communicate = mock_Popen.return_value.communicate
            mock_communicate.side_effect = [
                ("abcd1234", ""),
                ("http://example.com/repo", ""),
                ("", ""),
            ]
            # And mock the call to pdbstr to capture the srcsrv stream data.
            global srcsrv_stream
            srcsrv_stream = None

            def mock_pdbstr(args, cwd="", **kwargs):
                for arg in args:
                    if arg.startswith("-i:"):
                        global srcsrv_stream
                        srcsrv_stream = open(os.path.join(cwd, arg[3:])).read()
                return 0

            mock_call.side_effect = mock_pdbstr
            d = symbolstore.GetPlatformSpecificDumper(
                dump_syms="dump_syms",
                symbol_path=symbolpath,
                srcdirs=[srcdir],
                vcsinfo=True,
                srcsrv=True,
                copy_debug=True,
            )
            # stub out CopyDebug
            d.CopyDebug = lambda *args: True
            d.Process(os.path.join(self.test_dir, test_files[0]))
            self.assertNotEqual(srcsrv_stream, None)
            hgserver = [
                x.rstrip()
                for x in srcsrv_stream.splitlines()
                if x.startswith("HGSERVER=")
            ]
            self.assertEqual(len(hgserver), 1)
            self.assertEqual(hgserver[0].split("=")[1], "http://example.com/repo")

        @patch("subprocess.call")
        @patch("subprocess.Popen")
        @patch.dict("buildconfig.substs._dict", {"PDBSTR": "pdbstr"})
        def test_pdb_next_to_binary(self, mock_Popen, mock_call):
            """
            Test that pdbstr is run against the PDB next to the binary rather
            than against one in the current directory.
            """
            symbolpath = os.path.join(self.test_dir, "symbols")
            os.makedirs(symbolpath)
            srcdir = os.path.join(self.test_dir, "srcdir")
            os.makedirs(os.path.join(srcdir, ".hg"))
            sourcefile = os.path.join(srcdir, "foo.c")
            test_files = add_extension([os.path.join("target", "release", "foo")])
            self.add_test_files(test_files)
            mock_Popen.return_value.stdout = iter([
                f"MODULE os x86 {'X' * 33} foo.pdb",
                f"FILE 0 {sourcefile}",
                "PUBLIC xyz 123",
            ])
            mock_Popen.return_value.wait.return_value = 0
            mock_Popen.return_value.communicate.side_effect = [
                ("abcd1234", ""),
                ("http://example.com/repo", ""),
            ]
            pdbstr_calls = []

            def mock_pdbstr(args, cwd="", **kwargs):
                pdbstr_calls.append((args, cwd))
                return 0

            mock_call.side_effect = mock_pdbstr
            d = symbolstore.GetPlatformSpecificDumper(
                dump_syms="dump_syms",
                symbol_path=symbolpath,
                srcdirs=[srcdir],
                vcsinfo=True,
                srcsrv=True,
                copy_debug=True,
            )
            d.Process(os.path.join(self.test_dir, test_files[0]))
            self.assertEqual(len(pdbstr_calls), 1)
            args, cwd = pdbstr_calls[0]
            pdb_arg = next(a[3:] for a in args if a.startswith("-p:"))
            self.assertEqual(
                os.path.normpath(os.path.join(cwd, pdb_arg)),
                os.path.normpath(
                    os.path.join(self.test_dir, "target", "release", "foo.pdb")
                ),
            )


class TestInstallManifest(HelperMixin, unittest.TestCase):
    def setUp(self):
        HelperMixin.setUp(self)
        self.srcdir = os.path.join(self.test_dir, "src")
        os.mkdir(self.srcdir)
        self.objdir = os.path.join(self.test_dir, "obj")
        os.mkdir(self.objdir)
        self.manifest = InstallManifest()
        self.canonical_mapping = {}
        for s in ["src1", "src2"]:
            srcfile = realpath(os.path.join(self.srcdir, s))
            objfile = realpath(os.path.join(self.objdir, s))
            self.canonical_mapping[objfile] = srcfile
            self.manifest.add_copy(srcfile, s)
        self.manifest_file = os.path.join(self.test_dir, "install-manifest")
        self.manifest.write(self.manifest_file)

    def testMakeFileMapping(self):
        """
        Test that valid arguments are validated.
        """
        arg = "%s,%s" % (self.manifest_file, self.objdir)
        ret = symbolstore.validate_install_manifests([arg])
        self.assertEqual(len(ret), 1)
        manifest, dest = ret[0]
        self.assertTrue(isinstance(manifest, InstallManifest))
        self.assertEqual(dest, self.objdir)

        file_mapping = symbolstore.make_file_mapping(ret)
        for obj, src in self.canonical_mapping.items():
            self.assertTrue(obj in file_mapping)
            self.assertEqual(file_mapping[obj], src)

    def testMissingFiles(self):
        """
        Test that missing manifest files or install directories give errors.
        """
        missing_manifest = os.path.join(self.test_dir, "missing-manifest")
        arg = "%s,%s" % (missing_manifest, self.objdir)
        with self.assertRaises(IOError) as e:
            symbolstore.validate_install_manifests([arg])
            self.assertEqual(e.filename, missing_manifest)

        missing_install_dir = os.path.join(self.test_dir, "missing-dir")
        arg = "%s,%s" % (self.manifest_file, missing_install_dir)
        with self.assertRaises(IOError) as e:
            symbolstore.validate_install_manifests([arg])
            self.assertEqual(e.filename, missing_install_dir)

    def testBadManifest(self):
        """
        Test that a bad manifest file give errors.
        """
        bad_manifest = os.path.join(self.test_dir, "bad-manifest")
        with open(bad_manifest, "w") as f:
            f.write("junk\n")
        arg = "%s,%s" % (bad_manifest, self.objdir)
        with self.assertRaises(IOError) as e:
            symbolstore.validate_install_manifests([arg])
            self.assertEqual(e.filename, bad_manifest)

    def testBadArgument(self):
        """
        Test that a bad manifest argument gives an error.
        """
        with self.assertRaises(ValueError):
            symbolstore.validate_install_manifests(["foo"])


class TestFileMapping(HelperMixin, unittest.TestCase):
    def setUp(self):
        HelperMixin.setUp(self)
        self.srcdir = os.path.join(self.test_dir, "src")
        os.mkdir(self.srcdir)
        self.objdir = os.path.join(self.test_dir, "obj")
        os.mkdir(self.objdir)
        self.symboldir = os.path.join(self.test_dir, "symbols")
        os.mkdir(self.symboldir)

    @patch("subprocess.Popen")
    def testFileMapping(self, mock_Popen):
        files = [("a/b", "mozilla/b"), ("c/d", "foo/d")]
        if os.sep != "/":
            files = [[f.replace("/", os.sep) for f in x] for x in files]
        file_mapping = {}
        dumped_files = []
        expected_files = []
        self.make_dirs(os.path.join(self.objdir, "x", "y"))
        for s, o in files:
            srcfile = os.path.join(self.srcdir, s)
            self.make_file(srcfile)
            expected_files.append(realpath(srcfile))
            objfile = os.path.join(self.objdir, o)
            self.make_file(objfile)
            file_mapping[realpath(objfile)] = realpath(srcfile)
            dumped_files.append(os.path.join(self.objdir, "x", "y", "..", "..", o))
        # mock the dump_syms output
        file_id = ("X" * 33, "somefile")

        def mk_output(files):
            return iter(
                ["MODULE os x86 %s %s\n" % file_id]
                + ["FILE %d %s\n" % (i, s) for i, s in enumerate(files)]
                + ["PUBLIC xyz 123\n"]
            )

        mock_Popen.return_value.stdout = mk_output(dumped_files)
        mock_Popen.return_value.wait.return_value = 0

        d = symbolstore.Dumper("dump_syms", self.symboldir, file_mapping=file_mapping)
        f = os.path.join(self.objdir, "somefile")
        open(f, "w").write("blah")
        d.Process(f)
        expected_output = "".join(mk_output(expected_files))
        symbol_file = os.path.join(
            self.symboldir, file_id[1], file_id[0], file_id[1] + ".sym"
        )
        self.assertEqual(open(symbol_file).read(), expected_output)


class TestFunctional(HelperMixin, unittest.TestCase):
    """Functional tests of symbolstore.py, calling it with a real
    dump_syms binary and passing in a real binary to dump symbols from.

    Since the rest of the tests in this file mock almost everything and
    don't use the actual process pool like buildsymbols does, this tests
    that the way symbolstore.py gets called in buildsymbols works.
    """

    def setUp(self):
        HelperMixin.setUp(self)
        self.skip_test = False
        if buildconfig.substs["MOZ_BUILD_APP"] != "browser":
            self.skip_test = True
        if buildconfig.substs.get("ENABLE_STRIP"):
            self.skip_test = True
        # Bug 1608146.
        if buildconfig.substs.get("MOZ_CODE_COVERAGE"):
            self.skip_test = True
        self.topsrcdir = buildconfig.topsrcdir
        self.script_path = os.path.join(
            self.topsrcdir, "toolkit", "crashreporter", "tools", "symbolstore.py"
        )
        self.dump_syms = buildconfig.substs.get("DUMP_SYMS")
        if not self.dump_syms:
            self.skip_test = True

        if target_platform() == "WINNT":
            self.target_bin = os.path.join(
                buildconfig.topobjdir, "dist", "bin", "firefox.exe"
            )
        elif target_platform() == "Darwin":
            self.target_bin = os.path.join(
                buildconfig.topobjdir, "dist", "bin", "firefox"
            )
        else:
            self.target_bin = os.path.join(
                buildconfig.topobjdir, "dist", "bin", "firefox-bin"
            )

    def tearDown(self):
        HelperMixin.tearDown(self)

    def testSymbolstore(self):
        if self.skip_test:
            raise unittest.SkipTest("Skipping test in non-Firefox product")
        dist_include_manifest = os.path.join(
            buildconfig.topobjdir, "_build_manifests/install/dist_include"
        )
        dist_include = os.path.join(buildconfig.topobjdir, "dist/include")
        browser_app = os.path.join(buildconfig.topobjdir, "browser/app")
        output = subprocess.check_output(
            [
                sys.executable,
                self.script_path,
                "--vcs-info",
                "-s",
                self.topsrcdir,
                "--install-manifest=%s,%s" % (dist_include_manifest, dist_include),
                self.dump_syms,
                self.test_dir,
                self.target_bin,
            ],
            universal_newlines=True,
            stderr=None,
            cwd=browser_app,
        )
        lines = [l for l in output.splitlines() if l.strip()]
        self.assertEqual(
            1,
            len(lines),
            "should have one filename in the output; got %s" % repr(output),
        )
        symbol_file = os.path.join(self.test_dir, lines[0])
        self.assertTrue(os.path.isfile(symbol_file))
        symlines = open(symbol_file).readlines()
        file_lines = [l for l in symlines if l.startswith("FILE")]

        def check_hg_path(lines, match):
            match_lines = [l for l in file_lines if match in l]
            self.assertTrue(
                len(match_lines) >= 1, "should have a FILE line for " + match
            )
            # Skip this check for local git repositories.
            if not os.path.isdir(mozpath.join(self.topsrcdir, ".hg")):
                return
            for line in match_lines:
                filename = line.split(None, 2)[2]
                self.assertEqual("hg:", filename[:3])

        # Check that nsBrowserApp.cpp is listed as a FILE line, and that
        # it was properly mapped to the source repo.
        check_hg_path(file_lines, "nsBrowserApp.cpp")
        # Also check Sprintf.h to verify that files from dist/include
        # are properly mapped.
        check_hg_path(file_lines, "mfbt/Sprintf.h")


if __name__ == "__main__":
    mozunit.main()
