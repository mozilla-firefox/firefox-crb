#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Checks where install-firefox.sh asks the user for approval.

Must run as root in a disposable CI container: it creates a sudoer user and
installs Firefox system-wide. Each scenario runs the script in a pseudo
terminal and answers the sudo password and approval prompts it sees.
Scenarios run in order, and the last one installs Firefox. At the end, every
cleanup step is logged with a "[cleanup]" prefix: Firefox, the packages,
flatpaks, repositories and keys installed during the run, the sudoer, its
sudoers file, root's password and the apt configuration are removed or
restored, and the test fails if anything is left behind.

It refuses to run unless MOZ_AUTOMATION=1.

Usage: install-firefox-test-prompt.py --install-method <apt|flatpak|rpm|tarball>
"""

import argparse
import contextlib
import glob
import os
import pty
import pwd
import re
import secrets
import select
import shutil
import subprocess
import sys
import tempfile
import time

import pytest

SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "install-firefox.sh")
METHOD_ENV = "INSTALL_FIREFOX_TEST_METHOD"
METHODS = ["apt", "flatpak", "rpm", "tarball"]
USER = "fxtester"
SUDOERS_FILE = f"/etc/sudoers.d/{USER}"
PASSWORD = secrets.token_urlsafe(24)
TIMEOUT = 900

SUDO_PROMPT = re.compile(rb"\[sudo\] password for \S+:|^Password:", re.M)
# apt, dnf, zypper, flatpak and install-firefox.sh's own confirm() prompts.
APPROVAL_PROMPT = re.compile(rb"\[Y/n\]|\[y/N\]|\[y/n/[^\]]*\]")
# zypper colors its prompt, which splits "[y/n/...]" with escape sequences.
ANSI_ESCAPE = re.compile(rb"\x1b\[[0-9;?]*[A-Za-z]")
# Docker images for CI often make apt approve everything on its own.
APT_CONF_DIR = "/etc/apt/apt.conf.d"
APT_ASSUME_YES = re.compile(r"^\s*APT::Get::Assume-Yes\b.*$", re.M | re.I)
# openSUSE's default sudoers has "Defaults targetpw": sudo asks for root's
# password instead of the user's.
TARGETPW = re.compile(r"(?<![!\w])targetpw\b")
# Paths install-firefox.sh, apt, dnf, zypper or gpg may create. Those that
# didn't exist before the run are removed afterwards.
WATCHED_PATHS = [
    "/opt/firefox*",
    "/usr/local/bin/firefox*",
    "/etc/apt/keyrings",
    "/etc/apt/keyrings/packages.mozilla.org.asc",
    "/etc/apt/trusted.gpg.d/packages.mozilla.org.gpg",
    "/etc/apt/sources.list.d/mozilla.*",
    "/etc/apt/preferences.d/mozilla",
    "/var/lib/apt/lists/packages.mozilla.org_*",
    "/var/cache/apt/archives/*.deb",
    "/etc/yum.repos.d/mozilla-firefox.repo",
    "/var/cache/dnf/mozilla-firefox*",
    "/var/cache/libdnf5/mozilla-firefox*",
    "/etc/zypp/repos.d/mozilla-firefox.repo",
    "/var/cache/zypp/*/mozilla-firefox*",
    "/root/.gnupg",
    f"/home/{USER}",
    f"/var/mail/{USER}",
    f"/var/spool/mail/{USER}",
]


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


def log_cleanup(msg):
    print(f"[cleanup] {msg}", flush=True)


def cleanup_step(cleanup, desc, func, *args, **kwargs):
    """Registers func(*args, **kwargs) on the `cleanup` ExitStack, logging
    the step and whether it failed."""

    def step():
        log_cleanup(desc)
        try:
            func(*args, **kwargs)
        except Exception as e:
            log_cleanup(f"FAILED: {desc}: {e}")
            raise

    cleanup.callback(step)


def run_logged(argv):
    log_cleanup(f"$ {' '.join(argv)}")
    subprocess.run(argv, check=True, stdin=subprocess.DEVNULL)


def output_lines(argv):
    """Returns the set of lines argv prints, or an empty set if argv can't run."""
    try:
        out = subprocess.run(
            argv, capture_output=True, text=True, check=True, stdin=subprocess.DEVNULL
        ).stdout
    except (OSError, subprocess.CalledProcessError):
        return set()
    return {line.strip() for line in out.splitlines() if line.strip()}


def installed_debs():
    lines = output_lines(["dpkg-query", "-W", "-f", "${Status} ${binary:Package}\\n"])
    return {
        line.split()[-1] for line in lines if line.startswith("install ok installed ")
    }


def snapshot():
    """Returns what install-firefox.sh may change on the system."""
    return {
        "deb": installed_debs(),
        "rpm": output_lines(["rpm", "-qa"]),
        "flatpak": output_lines(["flatpak", "list", "--system", "--columns=ref"]),
        "flatpak-remote": output_lines([
            "flatpak",
            "remotes",
            "--system",
            "--columns=name",
        ]),
        "path": {p for pattern in WATCHED_PATHS for p in glob.glob(pattern)},
        "user": {USER} if user_exists(USER) else set(),
        "sudoers": {SUDOERS_FILE} if os.path.exists(SUDOERS_FILE) else set(),
    }


def remove_path(path):
    log_cleanup(f"rm -rf {path}")
    if os.path.isdir(path) and not os.path.islink(path):
        shutil.rmtree(path)
    elif os.path.lexists(path):
        os.remove(path)


def remove_new_packages(before):
    after = snapshot()
    debs = sorted(after["deb"] - before["deb"])
    if debs:
        run_logged(["apt-get", "purge", "-y", *debs])
    rpms = sorted(after["rpm"] - before["rpm"])
    if rpms:
        run_logged(["rpm", "-e", *rpms])
    refs = sorted(after["flatpak"] - before["flatpak"])
    if refs:
        run_logged([
            "flatpak",
            "uninstall",
            "--system",
            "--noninteractive",
            "-y",
            *refs,
        ])
    if not (debs or rpms or refs):
        log_cleanup("No new packages or flatpaks")


def remove_new_repositories(before):
    for remote in sorted(snapshot()["flatpak-remote"] - before["flatpak-remote"]):
        run_logged(["flatpak", "remote-delete", "--system", "--force", remote])
    zypper_repo = "/etc/zypp/repos.d/mozilla-firefox.repo"
    if os.path.exists(zypper_repo) and zypper_repo not in before["path"]:
        run_logged(["zypper", "--non-interactive", "removerepo", "mozilla-firefox"])
    new_paths = snapshot()["path"] - before["path"]
    for path in sorted(new_paths, key=len, reverse=True):
        remove_path(path)
    if not new_paths:
        log_cleanup("No new repository files or other paths")


def check_no_leftovers(before):
    after = snapshot()
    leftovers = {
        kind: sorted(after[kind] - before[kind])
        for kind in after
        if after[kind] - before[kind]
    }
    if leftovers:
        raise RuntimeError(f"Leftovers after cleanup: {leftovers}")
    log_cleanup("No leftovers: the system matches its state before the test")


def user_exists(name):
    try:
        pwd.getpwnam(name)
    except KeyError:
        return False
    return True


def sudo_asks_root_password():
    out = subprocess.run(
        ["sudo", "-l", "-U", USER], capture_output=True, text=True, check=True
    ).stdout
    return bool(TARGETPW.search(out))


def root_shadow_entry():
    """Returns root's (password hash, date of last password change)."""
    with open("/etc/shadow") as f:
        for line in f:
            fields = line.split(":")
            if fields[0] == "root":
                return fields[1], fields[2]
    raise RuntimeError("root not found in /etc/shadow")


def restore_root_password(old_hash, last_change):
    subprocess.run(["usermod", "-p", old_hash, "root"], check=True)
    if last_change:
        subprocess.run(["chage", "-d", last_change, "root"], check=True)


def set_password(user, password):
    subprocess.run(["chpasswd"], input=f"{user}:{password}\n".encode(), check=True)


def create_sudoer(cleanup):
    """Creates USER as a sudoer with PASSWORD, and registers its removal on
    the `cleanup` ExitStack."""
    if user_exists(USER):
        pytest.fail(f"User {USER} already exists; need a clean container")
    subprocess.check_call(["useradd", "-m", USER])
    cleanup_step(cleanup, f"Removing user {USER}", run_logged, ["userdel", "-r", USER])
    set_password(USER, PASSWORD)
    with open(SUDOERS_FILE, "w") as f:
        # Ask for the password on every sudo call so each scenario sees it.
        f.write(f"Defaults:{USER} timestamp_timeout=0\n{USER} ALL=(ALL) ALL\n")
    cleanup_step(cleanup, f"Removing {SUDOERS_FILE}", remove_path, SUDOERS_FILE)
    os.chmod(SUDOERS_FILE, 0o440)
    if sudo_asks_root_password():
        cleanup_step(
            cleanup,
            "Restoring root's password (sudo has targetpw)",
            restore_root_password,
            *root_shadow_entry(),
        )
        set_password("root", PASSWORD)


def write_file(path, content):
    with open(path, "w") as f:
        f.write(content)


def disable_apt_assume_yes(cleanup):
    if not os.path.isdir(APT_CONF_DIR):
        return
    for name in os.listdir(APT_CONF_DIR):
        path = os.path.join(APT_CONF_DIR, name)
        with open(path) as f:
            conf = f.read()
        if APT_ASSUME_YES.search(conf):
            cleanup_step(
                cleanup,
                f"Restoring APT::Get::Assume-Yes in {path}",
                write_file,
                path,
                conf,
            )
            write_file(path, APT_ASSUME_YES.sub("", conf))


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
    if os.environ.get("MOZ_AUTOMATION") != "1":
        pytest.fail(
            "Refusing to run outside automation (MOZ_AUTOMATION=1): this test "
            "creates a sudoer, may change the root password and installs "
            "Firefox system-wide."
        )
    if firefox_installed(method):
        pytest.fail("Firefox is already installed; need a clean container")
    # Not under pytest's tmp_path: its base directory is private to root, so
    # the sudoer could not read the script.
    before = snapshot()
    with contextlib.ExitStack() as cleanup:
        cleanup_step(cleanup, "Checking for leftovers", check_no_leftovers, before)
        cleanup_step(
            cleanup,
            "Removing the tarball install, repositories, keys and other files added during the test",
            remove_new_repositories,
            before,
        )
        cleanup_step(
            cleanup,
            "Removing Firefox and the packages and flatpaks installed during the test",
            remove_new_packages,
            before,
        )
        workdir = tempfile.mkdtemp(prefix="install-firefox-")
        cleanup_step(cleanup, f"Removing {workdir}", remove_path, workdir)
        os.chmod(workdir, 0o755)
        script = os.path.join(workdir, "install-firefox.sh")
        shutil.copy(SCRIPT, script)
        os.chmod(script, 0o644)
        create_sudoer(cleanup)
        if method == "apt":
            disable_apt_assume_yes(cleanup)
        yield script
        # pytest prints PASSED without a newline before the teardown runs.
        print(flush=True)
        log_cleanup("Starting")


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
    args = parser.parse_args()
    os.environ[METHOD_ENV] = args.install_method
    sys.exit(pytest.main(["-v", "-s", "-p", "no:cacheprovider", __file__]))
