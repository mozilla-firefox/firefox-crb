#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Checks where install-firefox.sh asks the user for approval.

Must run as root in a disposable container: it creates a sudoer user and
installs Firefox system-wide. Each scenario runs the script in a pseudo
terminal and answers the sudo password and approval prompts it sees.
Scenarios run in order, and the last one installs Firefox.

Usage: install-firefox-test-prompt.py --install-method <apt|rpm|tarball>
"""

import argparse
import os
import pty
import re
import select
import shutil
import subprocess
import sys
import time

import pytest

SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "install-firefox.sh")
METHOD_ENV = "INSTALL_FIREFOX_TEST_METHOD"
METHODS = ["apt", "rpm", "tarball"]
USER = "fxtester"
PASSWORD = "fx-Test-pw-1"
TIMEOUT = 900

SUDO_PROMPT = re.compile(rb"\[sudo\] password for \S+:|^Password:", re.M)
# apt, dnf, zypper and install-firefox.sh's own confirm() prompts.
APPROVAL_PROMPT = re.compile(rb"\[Y/n\]|\[y/N\]|\[y/n/[^\]]*\]")


def run_in_pty(argv, answer):
    """Runs argv in a pseudo terminal, answering every sudo prompt with
    PASSWORD and every approval prompt with `answer`. Returns
    (exit status, number of sudo prompts, number of approval prompts)."""
    pid, fd = pty.fork()
    if pid == 0:
        os.execvp(argv[0], argv)
    buf = b""
    sudo_prompts = approval_prompts = 0
    deadline = time.time() + TIMEOUT
    while time.time() < deadline:
        ready, _, _ = select.select([fd], [], [], 5)
        if not ready:
            continue
        try:
            data = os.read(fd, 4096)
        except OSError:
            break
        if not data:
            break
        sys.stdout.buffer.write(data)
        sys.stdout.flush()
        buf += data
        while True:
            sudo = SUDO_PROMPT.search(buf)
            approval = APPROVAL_PROMPT.search(buf)
            if not sudo and not approval:
                break
            if sudo and (not approval or sudo.start() < approval.start()):
                sudo_prompts += 1
                os.write(fd, PASSWORD.encode() + b"\n")
                buf = buf[sudo.end() :]
            else:
                approval_prompts += 1
                os.write(fd, answer.encode() + b"\n")
                buf = buf[approval.end() :]
        buf = buf[-512:]
    else:
        os.kill(pid, 9)
        raise RuntimeError(f"Timed out: {' '.join(argv)}")
    _, status = os.waitpid(pid, 0)
    os.close(fd)
    code = os.WEXITSTATUS(status) if os.WIFEXITED(status) else -1
    return code, sudo_prompts, approval_prompts


def create_sudoer():
    if subprocess.call(["id", USER], stdout=subprocess.DEVNULL) != 0:
        subprocess.check_call(["useradd", "-m", USER])
    # Some distros (e.g. openSUSE) ask for the root password instead.
    for user in (USER, "root"):
        subprocess.run(["chpasswd"], input=f"{user}:{PASSWORD}\n".encode(), check=True)
    with open(f"/etc/sudoers.d/{USER}", "w") as f:
        # Ask for the password on every sudo call so each scenario sees it.
        f.write(f"Defaults:{USER} timestamp_timeout=0\n{USER} ALL=(ALL) ALL\n")
    os.chmod(f"/etc/sudoers.d/{USER}", 0o440)


def firefox_installed(method):
    if method == "tarball":
        return os.path.exists("/opt/firefox/firefox")
    return shutil.which("firefox", path="/usr/bin:/usr/local/bin") is not None


def script_cmd(script, method, as_user):
    cmd = f"sh {script} --install-method {method} --lang en-US"
    if as_user:
        return ["su", "-s", "/bin/sh", "-c", "cd /tmp && LANG=C " + cmd, USER]
    return ["sh", "-c", "LANG=C " + cmd]


@pytest.fixture(scope="module")
def method():
    method = os.environ.get(METHOD_ENV)
    if method not in METHODS:
        pytest.fail(f"{METHOD_ENV} must be one of {', '.join(METHODS)}")
    return method


@pytest.fixture(scope="module")
def script(method, tmp_path_factory):
    if os.getuid() != 0:
        pytest.fail("Must run as root")
    if firefox_installed(method):
        pytest.fail("Firefox is already installed; need a clean container")
    workdir = tmp_path_factory.mktemp("install-firefox")
    os.chmod(workdir, 0o755)
    script = str(workdir / "install-firefox.sh")
    shutil.copy(SCRIPT, script)
    os.chmod(script, 0o644)
    create_sudoer()
    return script


def test_no_terminal_refuses(script, method):
    proc = subprocess.run(
        ["sh", script, "--install-method", method],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        check=False,
    )
    assert proc.returncode != 0
    assert b"--yes" in proc.stdout
    assert not firefox_installed(method)


# Order matters: only the last scenario installs Firefox.
@pytest.mark.parametrize(
    "as_user,answer",
    [
        pytest.param(False, "n", id="root-declines"),
        pytest.param(True, "n", id="sudoer-declines"),
        pytest.param(True, "y", id="sudoer-approves"),
    ],
)
def test_prompt(script, method, as_user, answer):
    approves = answer == "y"
    code, sudo_n, approval_n = run_in_pty(script_cmd(script, method, as_user), answer)
    assert (code == 0) == approves
    assert approval_n >= 1, "asked for approval"
    if as_user:
        if approves:
            assert sudo_n >= 1, "sudoer is asked for the password"
    else:
        assert sudo_n == 0, "root is not asked for a password"
    assert firefox_installed(method) == approves


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--install-method", required=True, choices=METHODS)
    os.environ[METHOD_ENV] = parser.parse_args().install_method
    sys.exit(pytest.main(["-v", "-s", "-p", "no:cacheprovider", __file__]))
