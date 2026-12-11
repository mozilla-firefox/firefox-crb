import io
import threading
from unittest.mock import Mock

import mozunit
from mozharness.mozilla.testing import testbase

WAIT_SECONDS = 10


def make_mixin(tmp_path, packages):
    mixin = Mock()
    mixin.config = {}
    mixin.query_abs_dirs.return_value = {
        "abs_work_dir": str(tmp_path),
        "abs_test_install_dir": str(tmp_path / "tests"),
    }
    mixin._read_packages_manifest.return_value = {"common": packages}
    mixin.query_build_dir_url.side_effect = lambda name: f"https://example.com/{name}"
    return mixin


def test_test_packages_download_in_parallel_and_extract_in_listed_order(tmp_path):
    mixin = make_mixin(tmp_path, ["a.tests.tar.zst", "b.tests.tar.zst"])
    both_started = threading.Barrier(2, timeout=WAIT_SECONDS)
    later_done = threading.Event()
    extracted = []

    def fetch(url):
        both_started.wait()
        if url == listed_urls()[0]:
            assert later_done.wait(WAIT_SECONDS)
        else:
            later_done.set()
        return io.BytesIO(url.encode())

    def listed_urls():
        return [
            f"https://example.com/{c.args[0]}"
            for c in mixin.query_build_dir_url.call_args_list
        ]

    mixin.fetch_archive.side_effect = fetch
    mixin.download_unpack.side_effect = lambda url, *a, **kw: extracted.append((
        url,
        kw["compressed_file"].read().decode(),
    ))

    testbase.TestingMixin._download_test_packages(mixin, ["common"], None)

    assert extracted == [(url, url) for url in listed_urls()]


def test_installer_downloads_while_test_packages_download(tmp_path):
    mixin = make_mixin(tmp_path, ["a.tests.tar.zst"])
    mixin.symbols_url = mixin.installer_url = mixin.test_url = None
    mixin.test_packages_url = "https://example.com/target.test_packages.json"
    installer_started = threading.Event()
    packages_started = threading.Event()

    def download_installer():
        installer_started.set()
        assert packages_started.wait(WAIT_SECONDS)

    def download_packages(suite_categories, extract_dirs):
        packages_started.set()
        assert installer_started.wait(WAIT_SECONDS)

    mixin._download_installer.side_effect = download_installer
    mixin._download_test_packages.side_effect = download_packages

    testbase.TestingMixin.download_and_extract(mixin)

    mixin._download_installer.assert_called_once_with()
    mixin._download_test_packages.assert_called_once_with(["common"], None)


def test_work_dir_is_created_before_the_installer_download_starts(tmp_path):
    mixin = make_mixin(tmp_path, ["a.tests.tar.zst"])
    mixin.symbols_url = mixin.installer_url = mixin.test_url = None
    mixin.test_packages_url = "https://example.com/target.test_packages.json"
    mixin._download_installer.side_effect = lambda: mixin.mkdir_p.assert_called_with(
        str(tmp_path)
    )

    testbase.TestingMixin.download_and_extract(mixin)

    mixin._download_installer.assert_called_once_with()


def test_installer_download_failure_stops_download_and_extract(tmp_path):
    mixin = make_mixin(tmp_path, ["a.tests.tar.zst"])
    mixin.symbols_url = mixin.installer_url = mixin.test_url = None
    mixin.test_packages_url = "https://example.com/target.test_packages.json"
    mixin._download_installer.side_effect = SystemExit(3)

    try:
        testbase.TestingMixin.download_and_extract(mixin)
    except SystemExit as e:
        assert e.code == 3
    else:
        raise AssertionError("download_and_extract did not exit")
    mixin._download_and_extract_symbols.assert_not_called()


if __name__ == "__main__":
    mozunit.main()
