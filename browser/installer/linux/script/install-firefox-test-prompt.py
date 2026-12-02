#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Checks where install-firefox.sh asks the user for approval.

Must run as root in a disposable container: it creates a sudoer user and
installs Firefox system-wide. Each scenario runs the script in a pseudo
terminal and answers the sudo password and approval prompts it sees.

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
import tempfile
import time

SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "install-firefox.sh")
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
        raise RuntimeError("Timed out: %s" % " ".join(argv))
    _, status = os.waitpid(pid, 0)
    os.close(fd)
    code = os.WEXITSTATUS(status) if os.WIFEXITED(status) else -1
    return code, sudo_prompts, approval_prompts


def create_sudoer():
    if subprocess.call(["id", USER], stdout=subprocess.DEVNULL) != 0:
        subprocess.check_call(["useradd", "-m", USER])
    # Some distros (e.g. openSUSE) ask for the root password instead.
    for user in (USER, "root"):
        subprocess.run(
            ["chpasswd"], input=("%s:%s\n" % (user, PASSWORD)).encode(), check=True
        )
    with open("/etc/sudoers.d/%s" % USER, "w") as f:
        # Ask for the password on every sudo call so each scenario sees it.
        f.write("Defaults:%s timestamp_timeout=0\n%s ALL=(ALL) ALL\n" % (USER, USER))
    os.chmod("/etc/sudoers.d/%s" % USER, 0o440)


def firefox_installed(method):
    if method == "tarball":
        return os.path.exists("/opt/firefox/firefox")
    return shutil.which("firefox", path="/usr/bin:/usr/local/bin") is not None


def script_cmd(script, method, as_user):
    cmd = "sh %s --install-method %s --lang en-US" % (script, method)
    if as_user:
        return ["su", "-s", "/bin/sh", "-c", "cd /tmp && LANG=C " + cmd, USER]
    return ["sh", "-c", "LANG=C " + cmd]


failures = []


def check(cond, msg):
    print("%s: %s" % ("PASS" if cond else "FAIL", msg), flush=True)
    if not cond:
        failures.append(msg)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--install-method", required=True, choices=["apt", "rpm", "tarball"]
    )
    method = parser.parse_args().install_method

    if os.getuid() != 0:
        sys.exit("Must run as root")
    if firefox_installed(method):
        sys.exit("Firefox is already installed; need a clean container")

    workdir = tempfile.mkdtemp()
    os.chmod(workdir, 0o755)
    script = os.path.join(workdir, "install-firefox.sh")
    shutil.copy(SCRIPT, script)
    os.chmod(script, 0o644)
    create_sudoer()

    print("== No terminal, no --yes: refuses to install", flush=True)
    proc = subprocess.run(
        ["sh", script, "--install-method", method],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        check=False,
    )
    check(proc.returncode != 0, "exits with an error")
    check(b"--yes" in proc.stdout, "error message mentions --yes")
    check(not firefox_installed(method), "nothing installed")

    print("== root declines", flush=True)
    code, sudo_n, approval_n = run_in_pty(script_cmd(script, method, False), "n")
    check(code != 0, "exits with an error")
    check(sudo_n == 0, "root is not asked for a password")
    check(approval_n >= 1, "root is asked for approval")
    check(not firefox_installed(method), "nothing installed")

    print("== sudoer declines", flush=True)
    code, sudo_n, approval_n = run_in_pty(script_cmd(script, method, True), "n")
    check(code != 0, "exits with an error")
    check(approval_n >= 1, "sudoer is asked for approval")
    check(not firefox_installed(method), "nothing installed")

    print("== sudoer approves", flush=True)
    code, sudo_n, approval_n = run_in_pty(script_cmd(script, method, True), "y")
    check(code == 0, "succeeds")
    check(sudo_n >= 1, "sudoer is asked for the password")
    check(approval_n >= 1, "sudoer is asked for approval")
    check(firefox_installed(method), "Firefox is installed")

    if failures:
        print("%d check(s) failed:" % len(failures))
        for f in failures:
            print("  " + f)
        sys.exit(1)
    print("All checks passed")


if __name__ == "__main__":
    main()
