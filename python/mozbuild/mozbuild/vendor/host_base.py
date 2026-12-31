# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, # You can obtain one at http://mozilla.org/MPL/2.0/.

import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import urllib

import mozfile
import requests
import urllib3


class HttpError(Exception):
    def __init__(self, status_code, url):
        super().__init__(status_code, url)
        self.status_code = status_code


class TagNotFound(Exception):
    """No matching tag was found in the upstream repository."""


class UpstreamUnavailableError(Exception):
    """The upstream host failed or couldn't be reached, even after retrying, so
    trying again later may work."""


def _is_unavailable_status(status_code):
    """Whether an HTTP status means the host failed or is busy, rather than that what
    was asked for is wrong. Includes those requests doesn't retry, such as
    Cloudflare's 520."""
    return status_code == 429 or status_code >= 500


def is_upstream_unavailable(error):
    """Whether error, or an error it was raised from, means the upstream host failed or
    couldn't be reached."""
    while error is not None:
        if isinstance(
            error,
            (
                UpstreamUnavailableError,
                requests.exceptions.ConnectionError,
                requests.exceptions.Timeout,
                requests.exceptions.RetryError,
                requests.exceptions.ChunkedEncodingError,
            ),
        ):
            return True
        if (
            isinstance(error, requests.exceptions.HTTPError)
            and error.response is not None
            and _is_unavailable_status(error.response.status_code)
        ):
            return True
        if isinstance(error, HttpError) and _is_unavailable_status(error.status_code):
            return True
        error = error.__cause__
    return False


# git's errors for an upstream host that failed or couldn't be reached, rather than
# for something that doesn't exist there
GIT_TRANSIENT_ERROR = re.compile(
    r"The requested URL returned error: (429|5\d\d)"
    r"|Could not resolve host"
    r"|Failed to connect"
    r"|Connection (timed out|reset|refused)"
    r"|Operation timed out"
    r"|SSL connection timeout"
    r"|Empty reply from server"
    r"|timed out after"
    r"|RPC failed"
    r"|early EOF"
    r"|the remote end hung up unexpectedly"
    r"|unexpected disconnect"
    r"|TLS connection was non-properly terminated"
    r"|SSL_ERROR_SYSCALL",
    re.IGNORECASE,
)
# Seconds to wait before each retry, like the backoff of BaseHost's HTTP retries
NETWORK_RETRY_DELAYS = (2, 4, 8, 16)
# Seconds a git command talking to the upstream host may take. curl, which git uses,
# waits up to 5 minutes for a connection, and a host that is down can take all of that.
GIT_TAG_FETCH_TIMEOUT = 120
GIT_CLONE_TIMEOUT = 600
# Seconds after which a git command that failed counts as slow, like one that timed
# out, such as when curl gave up on connecting after 5 minutes
GIT_SLOW_FAILURE = 60


def _run_git(args, cwd=None, timeout=None):
    """Run git, with its messages in English for GIT_TRANSIENT_ERROR, showing its
    error output (such as a clone's progress) as it goes, as well as returning it.
    Returns the CompletedProcess, and whether git was stopped after timeout seconds."""
    proc = subprocess.Popen(
        args,
        cwd=cwd,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        env=dict(os.environ, LC_ALL="C"),
        # So that stopping it stops the helpers it runs too, which share its stderr
        start_new_session=True,
    )
    chunks = []

    def copy_stderr():
        for chunk in iter(lambda: proc.stderr.read1(4096), b""):
            chunks.append(chunk)
            sys.stderr.write(chunk.decode("utf-8", errors="replace"))
            sys.stderr.flush()

    copier = threading.Thread(target=copy_stderr, daemon=True)
    copier.start()

    def stop():
        if hasattr(os, "killpg"):
            os.killpg(proc.pid, signal.SIGKILL)
        else:
            proc.kill()
        proc.wait()

    timed_out = False
    try:
        proc.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        timed_out = True
        stop()
    except BaseException:
        # Such as Ctrl-C, which git doesn't get, being in its own session
        stop()
        raise
    copier.join(timeout=10)
    stderr = b"".join(chunks).decode("utf-8", errors="replace")
    if timed_out:
        stderr += f"`{' '.join(args)}` timed out after {timeout} seconds\n"
    return (
        subprocess.CompletedProcess(
            args, 1 if timed_out else proc.returncode, None, stderr
        ),
        timed_out,
    )


def run_git_with_retries(args, cwd=None, before_retry=None, timeout=None):
    """Run a git command that talks to the upstream host, such as a fetch, and retry
    it when it fails because the host briefly failed or couldn't be reached, or when
    it takes longer than timeout seconds. A command that took that long, or that
    failed after GIT_SLOW_FAILURE seconds, is only retried once, as a host that is
    so slow is probably down. before_retry, if given, is called before each
    retry. Raises CalledProcessError, with git's output, if it fails for another
    reason, or UpstreamUnavailableError if the host is still unavailable."""
    slow_attempts = 0
    for delay in NETWORK_RETRY_DELAYS + (None,):
        start = time.monotonic()
        result, timed_out = _run_git(args, cwd, timeout)
        if result.returncode == 0:
            return result
        slow_attempts += time.monotonic() - start >= GIT_SLOW_FAILURE or timed_out
        transient = timed_out or GIT_TRANSIENT_ERROR.search(result.stderr)
        if delay is None or slow_attempts > 1 or not transient:
            break
        print(f"Retrying `{' '.join(args)}` in {delay} seconds.", file=sys.stderr)
        time.sleep(delay)
        if before_retry:
            before_retry()
    error = subprocess.CalledProcessError(
        result.returncode, args, result.stdout, result.stderr
    )
    if transient:
        # The last line saying why, which for a timeout is _run_git's
        reason = [
            line
            for line in result.stderr.splitlines()
            if GIT_TRANSIENT_ERROR.search(line)
        ][-1]
        raise UpstreamUnavailableError(
            f"`{' '.join(args)}` failed: {reason.strip()}"
        ) from error
    raise error


class BaseHost:
    MAX_RETRIES_DEFAULT = urllib3.util.Retry(
        total=5, backoff_factor=1, status_forcelist=[429, 500, 502, 503, 504]
    )

    def __init__(self, manifest, max_retries=MAX_RETRIES_DEFAULT):
        self.manifest = manifest
        self.repo_url = urllib.parse.urlparse(self.manifest["vendoring"]["url"])
        adapter = requests.adapters.HTTPAdapter(max_retries=max_retries)
        self.session = requests.Session()
        self.session.mount("http://", adapter)
        self.session.mount("https://", adapter)

    def get_json(self, url, **kwargs):
        """GET a JSON response from the host's API. A host can briefly answer with
        something else, such as an error page with a 200, so that is retried like the
        session retries a 5xx."""
        for delay in NETWORK_RETRY_DELAYS + (None,):
            response = self.session.get(url, **kwargs)
            response.raise_for_status()
            try:
                return self.parse_json(response.text)
            except ValueError as e:
                error = e
            if delay is None:
                break
            print(
                f"{url} didn't return JSON; retrying in {delay} seconds.",
                file=sys.stderr,
            )
            time.sleep(delay)
        raise UpstreamUnavailableError(
            f"{url} didn't return JSON: {response.text[:200]!r}"
        ) from error

    def parse_json(self, text):
        return json.loads(text)

    def upstream_tag(self, revision):
        """Temporarily fetch the repo's tags to get the latest tag and timestamp"""
        fetch_config = []
        if self.manifest["vendoring"].get("tolerate-git-fsck-errors", False):
            fetch_config += [
                "-c",
                "fetch.fsckObjects=false",
                "-c",
                "transfer.fsckObjects=false",
            ]

        with tempfile.TemporaryDirectory() as repo_clone:
            # Run git with cwd= rather than moving the process with os.chdir():
            # this directory is deleted when the block exits, so a caller that
            # handles the exceptions raised below would be left sitting in a
            # directory that no longer exists.
            subprocess.check_call(["git", "init", "--quiet"], cwd=repo_clone)

            def start_again():
                # A fetch stopped part way can leave .git/shallow.lock behind, which
                # would make the next one fail
                for name in os.listdir(repo_clone):
                    mozfile.remove(os.path.join(repo_clone, name))
                subprocess.check_call(["git", "init", "--quiet"], cwd=repo_clone)

            # Sorting tags by creatordate and reading a tag's date only needs the
            # tag objects and the commits they point at, so fetch just those: no
            # history, trees or file contents. HEAD is fetched too because git
            # fails a fetch whose only refspec matches nothing, and a repo without
            # tags should raise TagNotFound below.
            run_git_with_retries(
                ["git"]
                + fetch_config
                + [
                    "fetch",
                    "--quiet",
                    "--depth=1",
                    "--filter=tree:0",
                    self.manifest["vendoring"]["url"],
                    "HEAD",
                    "refs/tags/*:refs/tags/*",
                ],
                cwd=repo_clone,
                before_retry=start_again,
                timeout=GIT_TAG_FETCH_TIMEOUT,
            )
            revision_arg = []
            if revision and revision != "HEAD":
                revision_arg = [revision]

            try:
                tag = subprocess.run(
                    [
                        "git",
                        "--no-pager",
                        "tag",
                        "-l",
                        "--no-column",
                        "--sort=creatordate",
                    ]
                    + revision_arg,
                    cwd=repo_clone,
                    capture_output=True,
                    text=True,
                    check=True,
                ).stdout.splitlines()[-1]
            except IndexError:  # 0 lines of output, the tag does not exist
                if revision:
                    raise TagNotFound(f"Requested tag {revision} not found in source.")
                else:
                    raise TagNotFound("No tags found in source.")

            tag_timestamp = subprocess.run(
                [
                    "git",
                    "log",
                    "-1",
                    "--date=iso8601-strict",
                    "--format=%cd",
                    tag,
                ],
                cwd=repo_clone,
                capture_output=True,
                text=True,
                check=True,
            ).stdout.splitlines()[-1]
            return tag, tag_timestamp

    def upstream_snapshot(self, revision):
        raise Exception("Unimplemented for this subclass...")

    def upstream_path_to_file(self, revision, filepath):
        raise Exception("Unimplemented for this subclass...")

    def upstream_release_artifact(self, revision, release_artifact):
        raise Exception("Unimplemented for this subclass...")

    def _transform_single_file_to_destination(self, from_file, destination):
        shutil.copy2(from_file.name, destination)

    def download_single_file(self, url, destination):
        response = self.session.get(url, stream=True)
        if response.status_code == requests.codes.not_found:
            if os.path.isfile(destination):
                # File no longer exists remove local copy.
                os.remove(destination)
            return False

        if response.status_code != 200:
            raise HttpError(response.status_code, url)
        with mozfile.NamedTemporaryFile() as tmpfile:
            for data in response.iter_content(4096):
                tmpfile.write(data)

            tmpfile.seek(0)
            os.makedirs(os.path.dirname(destination), exist_ok=True)
            self._transform_single_file_to_destination(tmpfile, destination)
        return True
