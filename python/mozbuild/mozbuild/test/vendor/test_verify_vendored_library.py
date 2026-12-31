# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import importlib.util
import logging
import os
import subprocess
import sys
from unittest import mock

import buildconfig
import pytest
from mozunit import main

from mozbuild.vendor.vendor_manifest import UPSTREAM_UNAVAILABLE_EXIT_CODE

MOZ_YAML = "media/libogg/moz.yaml"
# What mach vendor printed when GitLab kept returning an error page
UNAVAILABLE_OUTPUT = (
    " 0:01.00 E The upstream host was unavailable, so try again later: "
    "https://gitlab.example/api/v4/projects/1/repository/commits/abc didn't "
    "return JSON: <html>502</html>\n"
    "https://gitlab.example/api/v4/projects/1/repository/commits/abc didn't return "
    "JSON; retrying in 16 seconds.\n"
)


@pytest.fixture
def verify():
    spec = importlib.util.spec_from_file_location(
        "verify_vendored_library",
        os.path.join(
            buildconfig.topsrcdir,
            "taskcluster",
            "scripts",
            "misc",
            "verify-vendored-library.py",
        ),
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    manifest = {"origin": {"revision": "abc"}, "vendoring": {}}
    with mock.patch.object(module, "load_moz_yaml", return_value=manifest):
        yield module


def mach_vendor(returncode, stderr):
    return mock.Mock(
        return_value=subprocess.CompletedProcess([], returncode, "", stderr)
    )


def test_re_vendor_when_the_upstream_host_is_unavailable(verify):
    run = mach_vendor(UPSTREAM_UNAVAILABLE_EXIT_CODE, UNAVAILABLE_OUTPUT)
    with mock.patch.object(verify.subprocess, "run", run):
        result = verify.re_vendor(MOZ_YAML, mock.Mock())

    assert result["status"] == "unavailable"
    # Not the last line, about retrying
    assert result["reason"].startswith("The upstream host was unavailable")


def test_re_vendor_when_vendoring_fails(verify):
    run = mach_vendor(1, "Traceback ...\nValueError: no such patch\n")
    with mock.patch.object(verify.subprocess, "run", run):
        result = verify.re_vendor(MOZ_YAML, mock.Mock())

    assert result["status"] == "error"
    assert result["reason"] == "ValueError: no such patch"


def verify_main(verify, tmp_path, *results, expected_fail=None):
    """Runs main() on a library for each of results, the first being MOZ_YAML,
    returning its exit status."""
    libraries = [MOZ_YAML] + [f"lib{n}/moz.yaml" for n in range(1, len(results))]
    args = ["verify-vendored-library.py"] + libraries
    if expected_fail:
        path = tmp_path / "expected-fail.yml"
        path.write_text(f'expected-fail:\n  {MOZ_YAML}: "{expected_fail}"\n')
        args += ["--expected-fail", str(path)]
    results = [
        dict(revision="abc", changed_files=[], output="", reproduce="", **result)
        for result in results
    ]
    with mock.patch.object(sys, "argv", args), mock.patch.multiple(
        verify,
        get_repository_object=mock.DEFAULT,
        restore_or_bail=mock.DEFAULT,
        re_vendor=mock.Mock(side_effect=results),
    ):
        try:
            verify.main()
        except SystemExit as e:
            return e.code
    return 0


UNAVAILABLE = {"status": "unavailable", "reason": "error: 503"}
REPRODUCES = {"status": "reproduces", "reason": ""}
DRIFT = {"status": "drift", "reason": "1 file(s) differ"}


def test_main_reports_an_unavailable_host_without_blaming_the_vendoring(
    verify, tmp_path, capsys
):
    # So that the task is retried
    assert (
        verify_main(verify, tmp_path, UNAVAILABLE, REPRODUCES)
        == UPSTREAM_UNAVAILABLE_EXIT_CODE
    )

    out = capsys.readouterr().out
    assert f"TEST-UNEXPECTED-ERROR | {MOZ_YAML} | UPSTREAM-UNAVAILABLE" in out
    assert "error: 503" in out
    assert "expected-fail" not in out


def test_main_with_an_expected_fail_library_whose_host_is_unavailable(
    verify, tmp_path, capsys, caplog
):
    caplog.set_level(logging.INFO)
    assert verify_main(verify, tmp_path, UNAVAILABLE, expected_fail="bug 1") == 0

    assert "TEST-UNEXPECTED" not in capsys.readouterr().out
    assert "because its upstream host was unavailable [bug 1]" in caplog.text
    assert "does not reproduce" not in caplog.text


def test_main_does_not_retry_when_a_library_failed_too(verify, tmp_path, capsys):
    """Retrying wouldn't help that library, and the failure must not be hidden
    behind the retries."""
    assert verify_main(verify, tmp_path, UNAVAILABLE, DRIFT) == 1

    out = capsys.readouterr().out
    assert "UPSTREAM-UNAVAILABLE" in out
    assert "lib1/moz.yaml | UNEXPECTED-FAIL" in out


if __name__ == "__main__":
    main()
