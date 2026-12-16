# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import json
import os
import shutil
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path
from unittest.mock import patch

import mozunit
import pytest

# need this so raptor imports work both from /raptor and via mach
here = Path(__file__).absolute().parent

raptor_dir = str(here.parent / "raptor")
sys.path.insert(0, raptor_dir)

from gecko_profile import GeckoProfile
from raptor_profiling import _profile_archive_paths


def test_profile_archive_paths():
    test_config = {"name": "nav-bench", "type": "pageload"}
    single_profile = [
        {
            "path": "/results/pages/example/first/data/geckoProfile-1.json.gz",
            "type": "cold",
        }
    ]
    assert _profile_archive_paths(test_config, single_profile) == [
        str(Path("nav-bench-pageload-cold", "browser-cycle-1.json.gz"))
    ]

    profiles = [
        single_profile[0],
        {
            "path": "/results/pages/example/second/data/geckoProfile-1.json.gz",
            "type": "cold",
        },
        {
            "path": "/results/pages/example/third/data/geckoProfile-2.json.gz",
            "type": "cold",
        },
    ]
    assert _profile_archive_paths(test_config, profiles) == [
        str(Path("nav-bench-pageload-cold", "first", "browser-cycle-1.json.gz")),
        str(Path("nav-bench-pageload-cold", "second", "browser-cycle-1.json.gz")),
        str(Path("nav-bench-pageload-cold", "third", "browser-cycle-2.json.gz")),
    ]

    warm_profile = [
        {
            "path": "/results/pages/example/warm/data/geckoProfile-1.json.gz",
            "type": "warm",
        }
    ]
    assert _profile_archive_paths(test_config, warm_profile) == [
        str(Path("nav-bench-pageload-warm", "page-cycle-1.json.gz"))
    ]

    # A suffix states the archived profile's own compression, e.g. once a
    # gzipped profile has been symbolicated into plain JSON.
    assert _profile_archive_paths(test_config, warm_profile, [".json"]) == [
        str(Path("nav-bench-pageload-warm", "page-cycle-1.json"))
    ]


@patch("logger.logger.RaptorLogger.info")
@patch("logger.logger.RaptorLogger.critical")
def test_browsertime_profiling(mock_log_info, mock_log_critical):
    result_dir = tempfile.mkdtemp()
    # untar geckoProfile.tar
    with tarfile.open(here / "geckoProfileTest.tar") as f:
        f.extractall(path=result_dir)

    # Makes sure we can run the profile process against a browsertime-generated
    # profile (geckoProfile-1.json in this test dir)
    upload_dir = tempfile.mkdtemp()
    symbols_path = tempfile.mkdtemp()
    raptor_config = {
        "symbols_path": symbols_path,
        "browsertime": True,
        "browsertime_result_dir": str(Path(result_dir, "amazon")),
    }
    test_config = {"name": "tp6"}
    try:
        profile = GeckoProfile(upload_dir, raptor_config, test_config)
        profile.symbolicate()
        profile.clean()
        arcname = os.environ["RAPTOR_LATEST_PROFILE"]
        assert os.stat(arcname).st_size > 1000000, "We got a 1mb+ zip"

        with zipfile.ZipFile(arcname) as arc:
            names = arc.namelist()
            assert len(names) == 1, f"Expected one profile, got {names}"
            name = names[0]
            assert os.path.basename(name).startswith("page-cycle-1."), (
                f"Unexpected profile name {name}"
            )
            # The extension has to state the profile's real compression; samply
            # and profiler.firefox.com go by it and don't sniff the content.
            with arc.open(name) as archived_profile:
                gzipped = archived_profile.read(2) == b"\x1f\x8b"
            assert gzipped == name.endswith(".gz"), (
                f"{name} holds {'gzipped data' if gzipped else 'plain JSON'}"
            )
    finally:
        shutil.rmtree(upload_dir)
        shutil.rmtree(symbols_path)
        shutil.rmtree(result_dir)


@pytest.mark.parametrize(
    "gecko_profile,extra_profiler_run,expected_subdir",
    [
        (True, False, ""),
        (False, True, "profiling"),
        (True, True, ""),
    ],
)
def test_collect_profiles_result_dir(
    tmp_path, gecko_profile, extra_profiler_run, expected_subdir
):
    result_dir = tmp_path / "results"
    for subdir in ("", "profiling"):
        data_dir = result_dir / subdir / "data"
        data_dir.mkdir(parents=True)
        (data_dir / "geckoProfile-1.json.gz").touch()
        (result_dir / subdir / "browsertime.json").write_text(
            json.dumps([{"files": {"geckoProfiles": ["data/geckoProfile-1.json.gz"]}}])
        )
    upload_dir = tmp_path / "upload"
    upload_dir.mkdir()
    raptor_config = {
        "symbols_path": None,
        "run_local": False,
        "browsertime": True,
        "browsertime_result_dir": str(result_dir),
        "gecko_profile": gecko_profile,
        "extra_profiler_run": extra_profiler_run,
    }
    profile = GeckoProfile(
        str(upload_dir), raptor_config, {"name": "test", "type": "benchmark"}
    )
    try:
        profiles = profile.collect_profiles()
    finally:
        profile.clean()

    assert [p["path"] for p in profiles] == [
        str(result_dir / expected_subdir / "data" / "geckoProfile-1.json.gz")
    ]


if __name__ == "__main__":
    mozunit.main()
