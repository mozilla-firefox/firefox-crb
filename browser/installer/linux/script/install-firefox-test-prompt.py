#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Checks where install-firefox.sh asks the user for approval.

Must run as root in a disposable container: it creates a sudoer user and
installs Firefox system-wide. Each scenario runs the script in a pseudo
terminal and answers the sudo password and approval prompts it sees.
Scenarios run in order, and the last one installs Firefox.

It refuses to run outside a container unless --allow-host is given.

Usage: install-firefox-test-prompt.py --install-method <apt|flatpak|rpm|tarball> [--allow-host]
"""

import argparse
import os
import pty
import pwd
import re
import select
import shutil
import subprocess
import sys
import tempfile
import time

import pytest

SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "install-firefox.sh")
METHOD_ENV = "INSTALL_FIREFOX_TEST_METHOD"
ALLOW_HOST_ENV = "INSTALL_FIREFOX_TEST_ALLOW_HOST"
CONTAINER_MARKERS = ["/.dockerenv", "/run/.containerenv"]
METHODS = ["apt", "flatpak", "rpm", "tarball"]
USER = "fxtester"
PASSWORD = "fx-Test-pw-1"
TIMEOUT = 900

SUDO_PROMPT = re.compile(rb"\[sudo\] password for \S+:|^Password:", re.M)
# apt, dnf, zypper, flatpak and install-firefox.sh's own confirm() prompts.
APPROVAL_PROMPT = re.compile(rb"\[Y/n\]|\[y/N\]|\[y/n/[^\]]*\]")
# zypper colors its prompt, which splits "[y/n/...]" with escape sequences.
ANSI_ESCAPE = re.compile(rb"\x1b\[[0-9;?]*[A-Za-z]")
# Docker images for CI often make apt approve everything on its own.
APT_CONF_DIR = "/etc/apt/apt.conf.d"
APT_ASSUME_YES = re.compile(r"^\s*APT::Get::Assume-Yes\b.*$", re.M | re.I)


def read_output(fd, deadline):
    """Returns the next chunk of output from fd, or b"" once it is closed.
    Raises TimeoutError after `deadline`."""
    while time.time() < deadline:
        ready, _, _ = select.select([fd], [], [], 5)
        if not ready:
            continue
        try:
            return os.read(fd, 4096)
        except OSError:
            return b""
    raise TimeoutError


def next_prompt(buf):
    """Returns (is_sudo, match) for the earliest prompt in buf, or None."""
    sudo = SUDO_PROMPT.search(buf)
    approval = APPROVAL_PROMPT.search(buf)
    if sudo and (not approval or sudo.start() < approval.start()):
        return True, sudo
    if approval:
        return False, approval
    return None


def answer_prompts(fd, buf, answer, counts):
    """Answers every prompt in buf and returns the unanswered tail of buf.
    counts["sudo"] and counts["approval"] are incremented per prompt."""
    while prompt := next_prompt(buf):
        is_sudo, match = prompt
        if is_sudo:
            counts["sudo"] += 1
            os.write(fd, PASSWORD.encode() + b"\n")
        else:
            counts["approval"] += 1
            os.write(fd, answer.encode() + b"\n")
        buf = buf[match.end() :]
    return buf[-512:]


def wait_exit(pid):
    _, status = os.waitpid(pid, 0)
    return os.WEXITSTATUS(status) if os.WIFEXITED(status) else -1


def become_user(name):
    """Switches the current process to user `name`, keeping the controlling
    terminal. `su -c` would start a new session without one, and sudo could
    then not ask for the password."""
    pw = pwd.getpwnam(name)
    os.fchown(0, pw.pw_uid, -1)
    os.initgroups(name, pw.pw_gid)
    os.setgid(pw.pw_gid)
    os.setuid(pw.pw_uid)
    os.environ.update(HOME=pw.pw_dir, USER=name, LOGNAME=name, SHELL="/bin/sh")
    os.chdir("/tmp")


def run_in_pty(argv, answer, user=None):
    """Runs argv in a pseudo terminal, as `user` if given, answering every
    sudo prompt with PASSWORD and every approval prompt with `answer`. Returns
    (exit status, number of sudo prompts, number of approval prompts)."""
    pid, fd = pty.fork()
    if pid == 0:
        try:
            if user:
                become_user(user)
            os.execvp(argv[0], argv)
        finally:
            os._exit(127)
    buf = b""
    counts = {"sudo": 0, "approval": 0}
    deadline = time.time() + TIMEOUT
    try:
        while data := read_output(fd, deadline):
            sys.stdout.buffer.write(data)
            sys.stdout.flush()
            buf = answer_prompts(fd, ANSI_ESCAPE.sub(b"", buf + data), answer, counts)
    except TimeoutError:
        os.kill(pid, 9)
        raise RuntimeError(f"Timed out: {' '.join(argv)}") from None
    finally:
        code = wait_exit(pid)
        os.close(fd)
    return code, counts["sudo"], counts["approval"]


def create_sudoer():
    if (
        subprocess.call(
            ["id", USER], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
        )
        != 0
    ):
        subprocess.check_call(["useradd", "-m", USER])
    # Some distros (e.g. openSUSE) ask for the root password instead.
    for user in (USER, "root"):
        subprocess.run(["chpasswd"], input=f"{user}:{PASSWORD}\n".encode(), check=True)
    with open(f"/etc/sudoers.d/{USER}", "w") as f:
        # Ask for the password on every sudo call so each scenario sees it.
        f.write(f"Defaults:{USER} timestamp_timeout=0\n{USER} ALL=(ALL) ALL\n")
    os.chmod(f"/etc/sudoers.d/{USER}", 0o440)


def disable_apt_assume_yes():
    if not os.path.isdir(APT_CONF_DIR):
        return
    for name in os.listdir(APT_CONF_DIR):
        path = os.path.join(APT_CONF_DIR, name)
        with open(path) as f:
            conf = f.read()
        if APT_ASSUME_YES.search(conf):
            with open(path, "w") as f:
                f.write(APT_ASSUME_YES.sub("", conf))


def in_container():
    return bool(os.environ.get("container")) or any(
        os.path.exists(path) for path in CONTAINER_MARKERS
    )


def firefox_installed(method):
    if method == "flatpak":
        return (
            subprocess.call(
                ["flatpak", "info", "--system", "org.mozilla.firefox"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            == 0
        )
    if method == "tarball":
        return os.path.exists("/opt/firefox/firefox")
    return shutil.which("firefox", path="/usr/bin:/usr/local/bin") is not None


def script_cmd(script, method):
    return [
        "env",
        "LANG=C",
        "sh",
        script,
        "--install-method",
        method,
        "--lang",
        "en-US",
    ]


@pytest.fixture(scope="module")
def method():
    method = os.environ.get(METHOD_ENV)
    if method not in METHODS:
        pytest.fail(f"{METHOD_ENV} must be one of {', '.join(METHODS)}")
    return method


@pytest.fixture(scope="module")
def script(method):
    if os.getuid() != 0:
        pytest.fail("Must run as root")
    if not in_container() and os.environ.get(ALLOW_HOST_ENV) != "1":
        pytest.fail(
            "Refusing to run outside a container: this test creates a sudoer, "
            "changes the root password and installs Firefox system-wide. "
            "Pass --allow-host to run it anyway."
        )
    if firefox_installed(method):
        pytest.fail("Firefox is already installed; need a clean container")
    # Not under pytest's tmp_path: its base directory is private to root, so
    # the sudoer could not read the script.
    workdir = tempfile.mkdtemp(prefix="install-firefox-")
    os.chmod(workdir, 0o755)
    script = os.path.join(workdir, "install-firefox.sh")
    shutil.copy(SCRIPT, script)
    os.chmod(script, 0o644)
    create_sudoer()
    if method == "apt":
        disable_apt_assume_yes()
    yield script
    shutil.rmtree(workdir, ignore_errors=True)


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
    code, sudo_n, approval_n = run_in_pty(
        script_cmd(script, method), answer, USER if as_user else None
    )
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
    parser.add_argument(
        "--allow-host",
        action="store_true",
        help="Run even if this does not look like a container",
    )
    args = parser.parse_args()
    os.environ[METHOD_ENV] = args.install_method
    if args.allow_host:
        os.environ[ALLOW_HOST_ENV] = "1"
    sys.exit(pytest.main(["-v", "-s", "-p", "no:cacheprovider", __file__]))
