# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import shutil
import subprocess
import sys
import time
from pathlib import Path
from unittest import mock

import pytest
import requests
from mozunit import main

from mozbuild.vendor import host_base
from mozbuild.vendor.host_git import GitHost
from mozbuild.vendor.host_gitlab import GitLabHost
from mozbuild.vendor.host_googlesource import GoogleSourceHost

UNAVAILABLE = (
    "fatal: unable to access 'https://gitlab.example/ogg/': "
    "The requested URL returned error: 503\n"
)
NOT_FOUND = "fatal: repository 'https://gitlab.example/ogg/' not found\n"
TIMED_OUT = "TIMED OUT"


def git_results(*stderrs):
    """A fake _run_git returning each stderr in turn, '' meaning success, and
    TIMED_OUT meaning git was stopped."""
    results = iter(stderrs)

    def run(args, cwd=None, timeout=None):
        stderr = next(results)
        if stderr is TIMED_OUT:
            # What _run_git adds when it stops git
            stderr = f"`{' '.join(args)}` timed out after {timeout} seconds\n"
            return subprocess.CompletedProcess(args, 1, None, stderr), True
        return subprocess.CompletedProcess(
            args, 128 if stderr else 0, None, stderr
        ), False

    return mock.Mock(side_effect=run)


@pytest.fixture
def sleeps():
    with mock.patch.object(host_base.time, "sleep") as sleep:
        yield sleep


def make_upstream(path, tag=None):
    path.mkdir()
    git = ["git", "-c", "user.name=T", "-c", "user.email=t@example.com"]
    subprocess.run(["git", "init", "--quiet"], cwd=path, check=True)
    (path / "a.c").write_text("int a;\n")
    subprocess.run(["git", "add", "a.c"], cwd=path, check=True)
    subprocess.run(git + ["commit", "--quiet", "-m", "a"], cwd=path, check=True)
    if tag:
        subprocess.run(git + ["tag", "-a", "-m", tag, tag], cwd=path, check=True)
    return path


def test_git_retries_while_the_host_is_unavailable(sleeps):
    run = git_results(UNAVAILABLE, UNAVAILABLE, "")
    with mock.patch.object(host_base, "_run_git", run):
        host_base.run_git_with_retries(["git", "fetch", "https://gitlab.example/ogg/"])

    assert run.call_count == 3
    assert [c.args[0] for c in sleeps.call_args_list] == [2, 4]


def test_git_gives_up_when_the_host_stays_unavailable(sleeps):
    run = git_results(*[UNAVAILABLE] * 5)
    with mock.patch.object(host_base, "_run_git", run):
        with pytest.raises(host_base.UpstreamUnavailableError, match="error: 503"):
            host_base.run_git_with_retries(["git", "fetch", "https://gitlab.example/"])

    assert run.call_count == 5


@pytest.mark.parametrize(
    "stderr",
    [
        # What git said when GitHub briefly didn't answer, after 5 minutes
        "fatal: unable to access 'https://github.com/lz4/lz4/': SSL connection timeout\n",
        "fatal: unable to access 'https://github.com/lz4/lz4/': Empty reply from server\n",
    ],
)
def test_git_retries_a_connection_that_failed(sleeps, stderr):
    run = git_results(stderr, "")
    with mock.patch.object(host_base, "_run_git", run):
        host_base.run_git_with_retries(["git", "fetch", "https://github.com/lz4/lz4"])

    assert run.call_count == 2


def test_git_that_takes_too_long_is_stopped_and_retried_once(sleeps):
    run = git_results(TIMED_OUT, "")
    with mock.patch.object(host_base, "_run_git", run):
        host_base.run_git_with_retries(
            ["git", "fetch", "https://github.com/lz4/lz4"], timeout=120
        )

    assert [c.args[2] for c in run.call_args_list] == [120, 120]


def test_git_that_keeps_taking_too_long_means_the_host_is_unavailable(sleeps):
    # A host that takes that long twice is probably down
    run = git_results(TIMED_OUT, TIMED_OUT, "")
    with mock.patch.object(host_base, "_run_git", run):
        with pytest.raises(
            host_base.UpstreamUnavailableError,
            match=r"`git fetch https://github.com/lz4/lz4` timed out after 120 seconds",
        ):
            host_base.run_git_with_retries(
                ["git", "fetch", "https://github.com/lz4/lz4"], timeout=120
            )

    assert run.call_count == 2


def test_git_that_keeps_failing_slowly_is_retried_once(sleeps):
    # Each attempt failing after 5 minutes, as when curl gives up on connecting
    ssl_timeout = "fatal: unable to access 'https://github.com/lz4/lz4/': SSL connection timeout\n"
    run = git_results(ssl_timeout, ssl_timeout, "")
    clock = mock.Mock(side_effect=[0, 300, 300, 600])
    with mock.patch.object(host_base, "_run_git", run):
        with mock.patch.object(host_base.time, "monotonic", clock):
            with pytest.raises(
                host_base.UpstreamUnavailableError, match="SSL connection timeout"
            ):
                host_base.run_git_with_retries(
                    ["git", "clone", "https://github.com/lz4/lz4"], timeout=600
                )

    assert run.call_count == 2


def test_git_does_not_retry_what_does_not_exist(sleeps):
    run = git_results(NOT_FOUND)
    with mock.patch.object(host_base, "_run_git", run):
        with pytest.raises(subprocess.CalledProcessError):
            host_base.run_git_with_retries(["git", "fetch", "https://gitlab.example/"])

    assert run.call_count == 1
    sleeps.assert_not_called()


@pytest.mark.skipif(sys.platform == "win32", reason="uses sh")
def test_run_git_shows_and_returns_english_errors(capsys):
    result, timed_out = host_base._run_git([
        "sh",
        "-c",
        'echo "LC_ALL=$LC_ALL" >&2; exit 3',
    ])

    assert (result.returncode, timed_out) == (3, False)
    assert result.stderr == "LC_ALL=C\n"
    # Shown as it goes, such as a clone's progress
    assert capsys.readouterr().err == "LC_ALL=C\n"


@pytest.mark.skipif(sys.platform == "win32", reason="uses sh and process groups")
def test_run_git_stops_what_takes_too_long():
    # The background sleep keeps stderr open, as the helpers git runs do
    start = time.monotonic()
    result, timed_out = host_base._run_git(
        ["sh", "-c", "sleep 60 & sleep 60"], timeout=1
    )

    assert timed_out
    assert time.monotonic() - start < 20
    assert result.returncode != 0
    assert "timed out after 1 seconds" in result.stderr


@pytest.mark.skipif(sys.platform == "win32", reason="uses sh and process groups")
def test_run_git_stops_what_is_interrupted():
    """git is in its own session, so it doesn't get Ctrl-C, and would otherwise
    carry on in the background."""
    procs = []
    real_wait = subprocess.Popen.wait

    def wait(proc, timeout=None):
        procs.append(proc)
        if len(procs) == 1:
            raise KeyboardInterrupt
        return real_wait(proc, timeout)

    with mock.patch.object(subprocess.Popen, "wait", wait):
        with pytest.raises(KeyboardInterrupt):
            host_base._run_git(["sh", "-c", "sleep 60 & sleep 60"])

    # The background sleep may take a moment to be reaped once it's killed
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        try:
            os.killpg(procs[0].pid, 0)
        except ProcessLookupError:
            break
        time.sleep(0.1)
    else:
        pytest.fail("git's process group is still running")


@pytest.mark.skipif(shutil.which("git") is None, reason="requires git")
def test_upstream_tag_fetches_again_after_a_fetch_is_stopped(tmp_path, sleeps):
    """A fetch with --depth stopped part way can leave .git/shallow.lock behind,
    which would make the next one fail, so it starts again from a new repository."""
    upstream = make_upstream(tmp_path / "upstream", tag="v1.0")
    real_run_git = host_base._run_git
    attempts = []

    def run_git(args, cwd=None, timeout=None):
        attempts.append(cwd)
        if len(attempts) == 1:
            (Path(cwd) / ".git" / "shallow.lock").touch()
            return subprocess.CompletedProcess(args, 1, None, "timed out after\n"), True
        assert not (Path(cwd) / ".git" / "shallow.lock").exists()
        return real_run_git(args, cwd, timeout)

    host = host_base.BaseHost({"vendoring": {"url": upstream.as_uri()}})
    with mock.patch.object(host_base, "_run_git", run_git):
        tag, timestamp = host.upstream_tag(None)

    assert tag == "v1.0"
    assert len(attempts) == 2


@pytest.mark.skipif(shutil.which("git") is None, reason="requires git")
def test_git_host_clones_again_into_an_empty_directory(tmp_path, sleeps):
    """A clone that failed part way may leave files behind, which would make the
    next clone into the same directory fail."""
    upstream = make_upstream(tmp_path / "upstream")
    real_run_git = host_base._run_git
    attempts = []

    def run_git(args, cwd=None, timeout=None):
        attempts.append((args, timeout))
        if len(attempts) == 1:
            # Fail like a dropped connection, after writing into the directory
            open(args[-1] + "/leftover", "w").close()
            return subprocess.CompletedProcess(
                args, 128, None, "fatal: early EOF\n"
            ), False
        return real_run_git(args, cwd, timeout)

    workdir = tmp_path / "clone"
    workdir.mkdir()
    with mock.patch.object(host_base, "_run_git", run_git):
        with mock.patch("tempfile.TemporaryDirectory") as tmpdir:
            tmpdir.return_value.name = str(workdir)
            GitHost({"vendoring": {"url": upstream.as_uri()}})

    assert len(attempts) == 2
    assert attempts[0][1] == host_base.GIT_CLONE_TIMEOUT
    assert (workdir / "a.c").exists()
    assert not (workdir / "leftover").exists()


def http_responses(*responses):
    """A fake session.get returning each (status, body) in turn."""
    results = iter(responses)

    def get(url, **kwargs):
        response = requests.Response()
        response.status_code, body = next(results)
        response._content = body.encode()
        response.url = url
        return response

    return mock.Mock(side_effect=get)


def host(cls, url="https://code.example/videolan/dav1d"):
    return cls({"vendoring": {"url": url}})


COMMIT = '{"id": "abc123", "committed_date": "2026-12-03T16:15:36.000+01:00"}'
ERROR_PAGE = "<html>Service briefly unavailable</html>"


def test_json_retries_a_response_that_is_not_json(sleeps):
    gitlab = host(GitLabHost)
    gitlab.session.get = http_responses((200, ERROR_PAGE), (200, COMMIT))

    assert gitlab.upstream_commit("abc123") == (
        "abc123",
        "2026-12-03T16:15:36.000+01:00",
    )
    assert gitlab.session.get.call_count == 2
    assert [c.args[0] for c in sleeps.call_args_list] == [2]


def test_json_gives_up_when_the_response_stays_wrong(sleeps):
    gitlab = host(GitLabHost)
    gitlab.session.get = http_responses(*[(200, ERROR_PAGE)] * 5)

    with pytest.raises(
        host_base.UpstreamUnavailableError,
        match="didn't return JSON: .*Service briefly",
    ):
        gitlab.upstream_commit("abc123")
    assert gitlab.session.get.call_count == 5


def test_json_does_not_retry_an_http_error(sleeps):
    gitlab = host(GitLabHost)
    gitlab.session.get = http_responses((404, '{"message": "404 Commit Not Found"}'))

    with pytest.raises(requests.HTTPError):
        gitlab.upstream_commit("abc123")
    sleeps.assert_not_called()


def test_googlesource_json_with_its_prefix(sleeps):
    googlesource = host(GoogleSourceHost, "https://chromium.googlesource.com/angle")
    googlesource.session.get = http_responses((
        200,
        ')]}\'\n{"commit": "abc123", "committer": {"time": "Tue Dec 08"}}',
    ))

    assert googlesource.upstream_commit("abc123") == ("abc123", "Tue Dec 08")
    sleeps.assert_not_called()


def http_error(status):
    response = requests.Response()
    response.status_code = status
    return requests.HTTPError(response=response)


@pytest.mark.parametrize(
    "error,unavailable",
    [
        (host_base.UpstreamUnavailableError("gone"), True),
        (requests.exceptions.ConnectionError(), True),
        (requests.exceptions.Timeout(), True),
        (requests.exceptions.RetryError(), True),
        (requests.exceptions.ChunkedEncodingError(), True),
        (http_error(503), True),
        (http_error(429), True),
        (http_error(520), True),
        (http_error(404), False),
        # From download_single_file
        (host_base.HttpError(520, "https://code.example/a.c"), True),
        (host_base.HttpError(429, "https://code.example/a.c"), True),
        (host_base.HttpError(403, "https://code.example/a.c"), False),
        (subprocess.CalledProcessError(128, ["git"]), False),
        (ValueError("not JSON"), False),
    ],
)
def test_is_upstream_unavailable(error, unavailable):
    assert host_base.is_upstream_unavailable(error) == unavailable

    # Also when a network error caused it
    try:
        try:
            raise error
        except Exception as e:
            raise RuntimeError("Could not fetch the source") from e
    except RuntimeError as wrapped:
        assert host_base.is_upstream_unavailable(wrapped) == unavailable


if __name__ == "__main__":
    main()
