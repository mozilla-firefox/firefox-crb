# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, # You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import subprocess
import sys
import tempfile

import mozfile

from mozbuild.vendor.host_base import GIT_CLONE_TIMEOUT, BaseHost, run_git_with_retries


class GitHost(BaseHost):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.workdir = tempfile.TemporaryDirectory(suffix="." + self.repo_url.netloc)

        def empty_workdir():
            for name in os.listdir(self.workdir.name):
                mozfile.remove(os.path.join(self.workdir.name, name))

        args = ["git", "clone"]
        if sys.stderr.isatty():
            # git only shows its progress on a terminal, and its error output is a pipe
            args.append("--progress")
        run_git_with_retries(
            args + [self.repo_url.geturl(), self.workdir.name],
            before_retry=empty_workdir,
            timeout=GIT_CLONE_TIMEOUT,
        )

    def upstream_commit(self, revision):
        sha = subprocess.check_output(
            ["git", "rev-parse", revision], cwd=self.workdir.name, text=True
        )
        created = subprocess.check_output(
            ["git", "show", "--no-patch", "--format=%ci", revision],
            cwd=self.workdir.name,
            text=True,
        )
        return sha.strip(), created.strip()

    def upstream_snapshot(self, revision):
        tarball = os.path.join(self.workdir.name, revision + ".tar")
        subprocess.check_call(
            ["git", "archive", "--format=tar", "-o", tarball, revision],
            cwd=self.workdir.name,
        )
        return "file://" + tarball
