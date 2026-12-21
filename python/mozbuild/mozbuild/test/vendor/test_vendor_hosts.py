# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import shutil
import subprocess
from unittest import mock

import pytest
from mozunit import main

from mozbuild.vendor import host_base
from mozbuild.vendor.host_git import GitHost

UNAVAILABLE = (
    "fatal: unable to access 'https://gitlab.example/ogg/': "
    "The requested URL returned error: 503\n"
)
NOT_FOUND = "fatal: repository 'https://gitlab.example/ogg/' not found\n"


def git_results(*stderrs):
    """A fake subprocess.run returning each stderr in turn, '' meaning success."""
    results = iter(stderrs)

    def run(args, **kwargs):
        stderr = next(results)
        return subprocess.CompletedProcess(args, 128 if stderr else 0, "", stderr)

    return mock.Mock(side_effect=run)


@pytest.fixture
def sleeps():
    with mock.patch.object(host_base.time, "sleep") as sleep:
        yield sleep


def test_git_retries_while_the_host_is_unavailable(sleeps):
    run = git_results(UNAVAILABLE, UNAVAILABLE, "")
    with mock.patch.object(host_base.subprocess, "run", run):
        host_base.run_git_with_retries(["git", "fetch", "https://gitlab.example/ogg/"])

    assert run.call_count == 3
    assert [c.args[0] for c in sleeps.call_args_list] == [2, 4]


def test_git_gives_up_when_the_host_stays_unavailable(sleeps):
    run = git_results(*[UNAVAILABLE] * 5)
    with mock.patch.object(host_base.subprocess, "run", run):
        with pytest.raises(subprocess.CalledProcessError) as error:
            host_base.run_git_with_retries(["git", "fetch", "https://gitlab.example/"])

    assert run.call_count == 5
    assert "returned error: 503" in error.value.stderr


def test_git_retries_a_connection_that_timed_out(sleeps):
    # What git said when GitHub briefly didn't answer, after 5 minutes
    timed_out = "fatal: unable to access 'https://github.com/lz4/lz4/': SSL connection timeout\n"
    run = git_results(timed_out, "")
    with mock.patch.object(host_base.subprocess, "run", run):
        host_base.run_git_with_retries(["git", "fetch", "https://github.com/lz4/lz4"])

    assert run.call_count == 2


def test_git_that_takes_too_long_is_stopped_and_retried(sleeps):
    calls = []

    def run(args, **kwargs):
        calls.append(kwargs.get("timeout"))
        if len(calls) == 1:
            raise subprocess.TimeoutExpired(args, kwargs["timeout"])
        return subprocess.CompletedProcess(args, 0, "", "")

    with mock.patch.object(host_base.subprocess, "run", run):
        host_base.run_git_with_retries(
            ["git", "fetch", "https://github.com/lz4/lz4"], timeout=120
        )

    assert calls == [120, 120]


def test_git_does_not_retry_what_does_not_exist(sleeps):
    run = git_results(NOT_FOUND)
    with mock.patch.object(host_base.subprocess, "run", run):
        with pytest.raises(subprocess.CalledProcessError):
            host_base.run_git_with_retries(["git", "fetch", "https://gitlab.example/"])

    assert run.call_count == 1
    sleeps.assert_not_called()


@pytest.mark.skipif(shutil.which("git") is None, reason="requires git")
def test_git_host_clones_again_into_an_empty_directory(tmp_path, sleeps):
    """A clone that failed part way may leave files behind, which would make the
    next clone into the same directory fail."""
    upstream = tmp_path / "upstream"
    upstream.mkdir()
    subprocess.run(["git", "init", "--quiet"], cwd=upstream, check=True)
    (upstream / "a.c").write_text("int a;\n")
    subprocess.run(["git", "add", "a.c"], cwd=upstream, check=True)
    subprocess.run(
        ["git", "-c", "user.name=T", "-c", "user.email=t@example.com", "commit"]
        + ["--quiet", "-m", "a"],
        cwd=upstream,
        check=True,
    )

    real_run = subprocess.run
    attempts = []

    def run(args, **kwargs):
        attempts.append(args)
        if len(attempts) == 1:
            # Fail like a dropped connection, after writing into the directory
            open(args[-1] + "/leftover", "w").close()
            return subprocess.CompletedProcess(args, 128, "", "fatal: early EOF\n")
        return real_run(args, **kwargs)

    workdir = tmp_path / "clone"
    workdir.mkdir()
    with mock.patch.object(host_base.subprocess, "run", run):
        with mock.patch("tempfile.TemporaryDirectory") as tmpdir:
            tmpdir.return_value.name = str(workdir)
            GitHost({"vendoring": {"url": upstream.as_uri()}})

    assert len(attempts) == 2
    assert (workdir / "a.c").exists()
    assert not (workdir / "leftover").exists()


if __name__ == "__main__":
    main()
