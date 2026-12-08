import json
import os
import shutil
import tempfile
import unittest
from unittest import mock

import mozunit
from mozharness.base.log import LogMixin
from mozharness.base.script import ScriptMixin
from mozharness.mozilla.testing.testbase import TestingMixin


class Harness(TestingMixin, ScriptMixin, LogMixin):
    def __init__(self, work_dir, mozinfo=None):
        super().__init__()
        self.config = {"download_symbols": "ondemand"}
        self.log_obj = None
        self.work_dir = work_dir
        self.test_packages_url = "https://example.com/target.test_packages.json"
        self.mozinfo = mozinfo
        self._download_installer = mock.Mock()
        self._download_and_extract_symbols = mock.Mock()

    def query_abs_dirs(self):
        return {"abs_work_dir": self.work_dir}

    def _download_test_packages(self, suite_categories, extract_dirs):
        if self.mozinfo is not None:
            tests_dir = os.path.join(self.work_dir, "tests")
            os.makedirs(tests_dir)
            with open(os.path.join(tests_dir, "mozinfo.json"), "w") as f:
                json.dump(self.mozinfo, f)


class TestDownloadSymbols(unittest.TestCase):
    def setUp(self):
        self.work_dir = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.work_dir)

    def download(self, mozinfo):
        harness = Harness(self.work_dir, mozinfo)
        harness.download_and_extract()
        return harness._download_and_extract_symbols

    def test_artifact_build_skips_symbols(self):
        self.download({"artifact": True}).assert_not_called()

    def test_full_build_downloads_symbols(self):
        self.download({"artifact": False}).assert_called_once()

    def test_missing_mozinfo_downloads_symbols(self):
        self.download(None).assert_called_once()


if __name__ == "__main__":
    mozunit.main()
