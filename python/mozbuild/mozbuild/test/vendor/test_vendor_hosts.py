# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import shutil
import subprocess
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
        with pytest.raises(host_base.UpstreamUnavailableError, match="error: 503"):
            host_base.run_git_with_retries(["git", "fetch", "https://gitlab.example/"])

    assert run.call_count == 5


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


def test_git_that_keeps_taking_too_long_means_the_host_is_unavailable(sleeps):
    def run(args, **kwargs):
        raise subprocess.TimeoutExpired(args, kwargs["timeout"])

    with mock.patch.object(
        host_base.subprocess, "run", mock.Mock(side_effect=run)
    ) as m:
        with pytest.raises(
            host_base.UpstreamUnavailableError,
            match=r"`git fetch https://github.com/lz4/lz4` timed out after 120 seconds",
        ):
            host_base.run_git_with_retries(
                ["git", "fetch", "https://github.com/lz4/lz4"], timeout=120
            )

    assert m.call_count == 5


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
        (http_error(404), False),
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
