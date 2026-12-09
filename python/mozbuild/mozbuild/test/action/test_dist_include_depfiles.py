# Any copyright is dedicated to the Public Domain.
# http://creativecommons.org/publicdomain/zero/1.0/

import os
from unittest import mock

import mozunit
from mozpack.test.test_files import TestWithTmpDir

from mozbuild.action import dist_include_depfiles

DEPFILE = """\
Foo.o: /src/Foo.cpp \\
  {include}/mozilla/Foo.h \\
  /src/Local.h \\
  {include}/nsString.h
/src/Foo.cpp:
{include}/mozilla/Foo.h:
/src/Local.h:
{include}/nsString.h:
"""

NODIST_DEPFILE = """\
Foo.o: /src/Foo.cpp \\
  /src/Local.h \\

/src/Foo.cpp:
/src/Local.h:
"""


class TestDistIncludeDepfiles(TestWithTmpDir):
    def setUp(self):
        super().setUp()
        self.state = self.tmppath("state")
        self.include = self.tmppath("dist/include")
        self.objdir = self.tmppath("dom/base")
        self.depfile = os.path.join(self.objdir, ".deps", "Foo.o.pp")
        self.dirs = self.tmppath("compile-dirs")
        os.makedirs(os.path.join(self.include, "mozilla"))
        os.makedirs(os.path.dirname(self.depfile))
        self.write(os.path.join(self.include, "mozilla", "Foo.h"))
        self.write(os.path.join(self.include, "nsString.h"))
        self.write(self.depfile, DEPFILE.format(include=self.include))
        self.write(self.dirs, f"{self.objdir} {self.tmppath('missing')}")

    def write(self, path, content=""):
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(content)

    def read(self, path):
        with open(path, encoding="utf-8") as fh:
            return fh.read()

    def check(self):
        return dist_include_depfiles.check(self.state, self.include, self.dirs)

    def commit(self):
        dist_include_depfiles.commit(self.state)

    def test_check_without_snapshot(self):
        self.assertFalse(self.check())
        self.assertFalse(os.path.exists(f"{self.depfile}.nodist"))

    def test_check_unchanged(self):
        self.check()
        self.commit()
        self.assertTrue(self.check())
        self.assertEqual(self.read(f"{self.depfile}.nodist"), NODIST_DEPFILE)

    def test_check_uncommitted(self):
        self.check()
        self.assertFalse(self.check())

    def test_check_header_touched(self):
        self.check()
        self.commit()
        header = os.path.join(self.include, "nsString.h")
        stat = os.stat(header)
        os.utime(header, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1))
        self.assertFalse(self.check())
        self.assertFalse(os.path.exists(f"{self.depfile}.nodist"))

    def test_check_header_added(self):
        self.check()
        self.commit()
        self.write(os.path.join(self.include, "nsTArray.h"))
        self.assertFalse(self.check())

    def test_check_header_removed(self):
        self.check()
        self.commit()
        os.remove(os.path.join(self.include, "nsString.h"))
        self.assertFalse(self.check())

    def test_check_refreshes_stale_nodist(self):
        self.check()
        self.commit()
        self.check()
        self.write(self.depfile, "Foo.o: /src/Foo.cpp /src/Other.h\n")
        stat = os.stat(f"{self.depfile}.nodist")
        os.utime(self.depfile, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1))
        self.assertTrue(self.check())
        self.assertEqual(
            self.read(f"{self.depfile}.nodist"), "Foo.o: /src/Foo.cpp /src/Other.h\n"
        )

    def test_filter_depfile_windows_paths(self):
        text = (
            "Foo.obj: c:\\src\\Foo.cpp \\\n"
            "  c:\\obj\\dist\\include\\mozilla\\Foo.h\n"
            "c:\\obj\\dist\\include\\mozilla\\Foo.h:\n"
        )
        with mock.patch.object(dist_include_depfiles.os, "name", "nt"):
            filtered = dist_include_depfiles.filter_depfile(text, "C:/obj/dist/include")
        self.assertEqual(filtered, "Foo.obj: c:\\src\\Foo.cpp \\\n\n")

    def test_filter_depfile_several_tokens_per_line(self):
        text = f"Foo.o: /src/Foo.cpp {self.include}/a.h /src/b.h \\\n  {self.include}/c.h\n"
        self.assertEqual(
            dist_include_depfiles.filter_depfile(text, self.include),
            "Foo.o: /src/Foo.cpp /src/b.h \\\n\n",
        )

    def test_filter_depfile_keeps_sibling_directory(self):
        text = (
            f"Foo.o: /src/Foo.cpp \\\n  {self.include}2/Foo.h\n{self.include}2/Foo.h:\n"
        )
        self.assertEqual(dist_include_depfiles.filter_depfile(text, self.include), text)

    def test_commit_without_check(self):
        self.commit()
        self.assertFalse(self.check())

    def test_main_check_output(self):
        self.check()
        self.commit()
        args = [
            "check",
            "--state-dir",
            self.state,
            "--include-dir",
            self.include,
            "--dirs-file",
            self.dirs,
        ]
        with mock.patch("builtins.print") as print_:
            self.assertEqual(dist_include_depfiles.main(args), 0)
        print_.assert_called_once_with("unchanged")


if __name__ == "__main__":
    mozunit.main()
