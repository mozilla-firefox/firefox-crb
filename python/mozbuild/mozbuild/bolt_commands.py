# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import argparse
import contextlib
import glob
import os
import re
import shlex
import shutil
import signal
import subprocess
import time

import mozpack.path as mozpath
from mach.decorators import Command, CommandArgument

from mozbuild.base import BuildEnvironmentNotFoundException

BOLT_OPTIONS = [
    "-reorder-blocks=ext-tsp",
    "-reorder-functions=cdsort",
    "-split-functions",
    "-split-all-cold",
    "-split-eh",
    "-lite",
    "-dyno-stats",
]

INSTRUMENT_OPTIONS = [
    "-instrument",
    "-instrumentation-file-append-pid",
    # Firefox processes usually end with _exit(), which skips the exit hook of
    # the instrumentation runtime. A watcher process dumps the counters once
    # the process is gone instead. It also dumps them every sleep time, which
    # is slow for libxul, so use a sleep time longer than the training run.
    "-instrumentation-sleep-time=86400",
    "-instrumentation-no-counters-clear",
    # The indirect call counters are protected by spinlocks, which a thread
    # may hold when the process exits. The watcher then spins forever.
    "-instrument-calls=false",
    # Instrumented hand-written assembly crashes, and on aarch64, llvm-bolt
    # can't update the adr references between dav1d's inverse transforms.
    r"-skip-funcs=dav1d_.*,\.\.@.*,inv_.*_neon.*",
    "-strict=0",
]


class Bolt:
    def __init__(self, command_context, binary=None):
        """Without a binary, work on the Firefox of the current build."""
        self.python = command_context.virtualenv_manager.python_path
        self.topsrcdir = command_context.topsrcdir
        self.substs = {}
        self.relrhack = None
        in_build = not binary
        if in_build:
            try:
                self.substs = command_context.substs
                binary = mozpath.join(
                    command_context.topobjdir,
                    "dist",
                    "bin",
                    self.substs["MOZ_APP_NAME"],
                )
                # libxul is linked with relrhack --defer-hack, as llvm-bolt
                # can't read its output: hack what llvm-bolt writes.
                if self.substs.get("RELRHACK"):
                    self.relrhack = mozpath.join(
                        command_context.topobjdir,
                        "build",
                        "unix",
                        "elfhack",
                        self.substs["RELRHACK_LINKER"],
                    )
            except BuildEnvironmentNotFoundException:
                pass
        self.binary = binary and os.path.abspath(binary)
        dist_bin = os.path.dirname(self.binary or "")
        self.libxul = mozpath.join(dist_bin, "libxul.so")
        # In a build, not in dist/bin, so that it is neither packaged nor
        # symbolicated.
        self.workdir = mozpath.join(
            os.path.dirname(dist_bin) if in_build else dist_bin, "bolt"
        )
        self.original = mozpath.join(self.workdir, "libxul.so")
        self.fdata = mozpath.join(self.workdir, "libxul.fdata")

    def check(self, need_bolt_build=True):
        if not self.binary or not os.path.exists(self.libxul):
            print("No Firefox found. Build it, or pass --binary.")
        elif need_bolt_build and not self.substs.get("MOZ_BOLT"):
            print("This build was not configured with --enable-link-for-bolt.")
        else:
            os.makedirs(self.workdir, exist_ok=True)
            return True
        return False

    def tool(self, subst, name):
        """Find a tool from configure, the clang toolchain fetched in
        automation, or the PATH."""
        if self.substs.get(subst):
            return self.substs[subst]
        paths = [os.environ.get("PATH", "")]
        if fetches := os.environ.get("MOZ_FETCHES_DIR"):
            paths.insert(0, mozpath.join(fetches, "clang", "bin"))
        if path := shutil.which(name, path=os.pathsep.join(paths)):
            return path
        raise Exception(f"Could not find {name}")

    def bolt(self, *args):
        subprocess.check_call([self.tool("LLVM_BOLT", "llvm-bolt")] + list(args))

    def strip(self, source, output):
        subprocess.check_call([
            self.tool("OBJCOPY", "llvm-objcopy"),
            "--strip-debug",
            source,
            output,
        ])

    def is_hacked(self, path):
        """Whether relrhack hid the RELR relocations of the library, by
        renaming their dynamic tags with DT_RELRHACK_BIT."""
        dynamic = subprocess.check_output(
            [self.tool("READELF", "llvm-readelf"), "-d", "-W", path], text=True
        )
        return re.search(r"^\s*0x0*8000024\s", dynamic, re.MULTILINE) is not None

    def hack(self, path):
        if self.relrhack and not self.is_hacked(path):
            subprocess.check_call([self.relrhack, "--hack", path])

    def is_bolted(self, path):
        sections = subprocess.check_output(
            [self.tool("READELF", "llvm-readelf"), "-S", "-W", path], text=True
        )
        return ".note.bolt_info" in sections


def _llvm_bolt_args(args):
    args = args or []
    return args[1:] if args[:1] == ["--"] else args


def _wait_for_watchers(path, timeout):
    """Wait for the watcher processes, the only ones left mapping the
    instrumented library, to write their profile."""
    deadline = time.monotonic() + timeout
    while True:
        pids = []
        for pid in filter(str.isdigit, os.listdir("/proc")):
            with contextlib.suppress(OSError), open(f"/proc/{pid}/maps") as fh:
                if path in fh.read():
                    pids.append(int(pid))
        if not pids:
            return
        if time.monotonic() > deadline:
            print(f"Killing {len(pids)} instrumentation processes")
            for pid in pids:
                with contextlib.suppress(OSError):
                    os.kill(pid, signal.SIGKILL)
            return
        time.sleep(1)


def _train(bolt, extended_corpus, bolt_args):
    instr_dir = mozpath.join(bolt.workdir, "instrumentation")
    shutil.rmtree(instr_dir, ignore_errors=True)
    os.makedirs(instr_dir)

    # The watchers inherit the output of Firefox, which the harness reads to
    # the end: send it to a file, so that they don't block the harness.
    log = mozpath.join(instr_dir, "firefox.log")
    wrapper = bolt.binary + "-bolt-training"

    os.replace(bolt.libxul, bolt.original)
    try:
        with open(wrapper, "w") as fh:
            fh.write(
                f'#!/bin/sh\nexec {shlex.quote(bolt.binary)} "$@" '
                f">>{shlex.quote(log)} 2>&1\n"
            )
        os.chmod(wrapper, 0o755)
        # llvm-bolt needs a lot less memory without the debug info.
        nodebug = mozpath.join(instr_dir, "libxul.so")
        bolt.strip(bolt.original, nodebug)
        bolt.bolt(
            nodebug,
            "-o",
            bolt.libxul,
            "-instrumentation-file=" + mozpath.join(instr_dir, "libxul"),
            # The runtime otherwise finds libxul through /proc/self/map_files,
            # which containers may not allow reading.
            "-instrumentation-binpath=" + bolt.libxul,
            *INSTRUMENT_OPTIONS,
            *bolt_args,
        )
        bolt.hack(bolt.libxul)
        cmd = [
            bolt.python,
            mozpath.join(bolt.topsrcdir, "build", "pgo", "profileserver.py"),
            "--binary",
            wrapper,
        ]
        if extended_corpus:
            cmd += ["--extended-corpus", os.path.abspath(extended_corpus)]
        env = dict(os.environ, MOZ_HEADLESS="1", PYTHONUNBUFFERED="1")
        status = subprocess.call(cmd, cwd=bolt.workdir, env=env)
        # /proc/<pid>/maps has the path with symbolic links resolved.
        _wait_for_watchers(os.path.realpath(bolt.libxul), timeout=300)
        if status:
            raise Exception(f"The training run failed with code {status}")
    finally:
        os.replace(bolt.original, bolt.libxul)
        with contextlib.suppress(FileNotFoundError):
            os.remove(wrapper)
        if (upload_path := os.environ.get("UPLOAD_PATH")) and os.path.exists(log):
            shutil.copy(log, mozpath.join(upload_path, "bolt-training.log"))

    profiles = glob.glob(mozpath.join(instr_dir, "libxul*.fdata"))
    profiles = [p for p in profiles if os.path.getsize(p)]
    if not profiles:
        raise Exception("The instrumented libxul did not write any profile")
    with open(bolt.fdata, "wb") as fh:
        subprocess.check_call(
            [bolt.tool("MERGE_FDATA", "merge-fdata")] + profiles, stdout=fh
        )
    return nodebug


def _download_profile(task_id, output, timeout=20 * 60):
    """Download the profile of a bolt-profile task, waiting up to `timeout`
    seconds for the task to complete. Return whether it did."""
    import lzma

    import requests
    from redo import retry

    root_url = os.environ.get(
        "TASKCLUSTER_ROOT_URL", "https://firefox-ci-tc.services.mozilla.com"
    )
    task_url = f"{root_url}/api/queue/v1/task/{task_id}"
    url = f"{task_url}/artifacts/public/build/libxul.yaml.xz"

    def state():
        r = requests.get(f"{task_url}/status", timeout=60)
        r.raise_for_status()
        return r.json()["status"]["state"]

    deadline = time.monotonic() + timeout
    while (current := retry(state, retry_exceptions=(requests.RequestException,))) in (
        "unscheduled",
        "pending",
        "running",
    ):
        if time.monotonic() > deadline:
            break
        print(f"Waiting for the BOLT profile task {task_id}, {current}")
        time.sleep(60)
    if current != "completed":
        print(f"The BOLT profile task {task_id} is {current}")
        return False

    def download():
        print(f"Downloading {url}")
        with requests.get(url, stream=True, timeout=60) as r:
            r.raise_for_status()
            r.raw.decode_content = True
            with lzma.open(r.raw) as src, open(output, "wb") as fh:
                shutil.copyfileobj(src, fh)

    retry(
        download,
        attempts=5,
        sleeptime=10,
        retry_exceptions=(requests.RequestException, lzma.LZMAError, EOFError),
    )
    return True


@Command(
    "bolt-profile",
    category="post-build",
    description="Profile an instrumented libxul running the PGO training corpus.",
)
@CommandArgument(
    "--output",
    help="Path of the profile. Defaults to $objdir/dist/bolt/libxul.fdata, or "
    "bolt/libxul.fdata next to libxul with --binary. With a .yaml extension, "
    "the profile can be applied to later builds.",
)
@CommandArgument(
    "--binary",
    help="Firefox to profile instead of the one of the build. Its libxul must "
    "not have been stripped.",
)
@CommandArgument("--extended-corpus", help="Directory of the extended PGO corpus.")
@CommandArgument(
    "bolt_args",
    nargs=argparse.REMAINDER,
    help="Extra arguments for llvm-bolt, after --.",
)
def bolt_profile(
    command_context, output=None, binary=None, extended_corpus=None, bolt_args=None
):
    bolt = Bolt(command_context, binary)
    if not bolt.check(need_bolt_build=not binary):
        return 1
    if bolt.is_bolted(bolt.libxul):
        print(f"{bolt.libxul} is already optimized; relink it before profiling.")
        return 1

    stripped = _train(bolt, extended_corpus, _llvm_bolt_args(bolt_args))
    output = os.path.abspath(output or bolt.fdata)
    if output.endswith(".yaml"):
        # The YAML format records a hash of each basic block, with which
        # llvm-bolt matches the profile to a later build (-infer-stale-profile).
        # The stripped libxul has the same code, and needs less memory.
        scratch = mozpath.join(bolt.workdir, "libxul.so.yaml-conversion")
        bolt.bolt(
            stripped, "-o", scratch, "-data", bolt.fdata, "-w", output, "-strict=0"
        )
        os.remove(scratch)
    elif output != bolt.fdata:
        shutil.move(bolt.fdata, output)
    os.remove(stripped)
    print(f"BOLT profile written to {output}")
    return 0


@Command(
    "bolt-optimize",
    category="post-build",
    description="Rewrite libxul in place with llvm-bolt and a profile.",
)
@CommandArgument(
    "--profile",
    help="Path of the profile. Defaults to $objdir/dist/bolt/libxul.fdata. A "
    ".yaml profile collected on an earlier build is matched to this build.",
)
@CommandArgument(
    "--profile-task",
    help="Download the profile from this bolt-profile task, once it completed. "
    "When empty, or when the task doesn't complete, leave libxul as is.",
)
@CommandArgument(
    "--save-original",
    metavar="PATH",
    help="Save libxul before optimization, without debug info, in a .tar.zst "
    "archive for the bolt-profile task.",
)
@CommandArgument(
    "--no-debug-info",
    action="store_true",
    help="Drop the debug info instead of updating it, which needs about 30GB "
    "of memory for libxul.",
)
@CommandArgument(
    "bolt_args",
    nargs=argparse.REMAINDER,
    help="Extra arguments for llvm-bolt, after --.",
)
def bolt_optimize(
    command_context,
    profile=None,
    profile_task=None,
    save_original=None,
    no_debug_info=False,
    bolt_args=None,
):
    bolt = Bolt(command_context)
    if not bolt.check():
        return 1
    if save_original:
        import tarfile

        import zstandard

        stripped = mozpath.join(bolt.workdir, "libxul.so.stripped")
        bolted = bolt.is_bolted(bolt.libxul)
        bolt.strip(bolt.original if bolted else bolt.libxul, stripped)
        with open(save_original, "wb") as fh:
            with zstandard.ZstdCompressor(threads=-1).stream_writer(fh) as zfh:
                with tarfile.open(fileobj=zfh, mode="w|") as tar:
                    tar.add(stripped, arcname="prebolt/libxul.so")
        os.remove(stripped)
    if profile_task is not None:
        profile = mozpath.join(bolt.workdir, "libxul.yaml")
        if not profile_task or not _download_profile(profile_task, profile):
            print("No BOLT profile; libxul is not optimized.")
            bolt.hack(bolt.libxul)
            return 0
    profile = profile or bolt.fdata
    if not os.path.exists(profile):
        print(f"{profile} does not exist. Run ./mach bolt-profile first.")
        return 1

    # Keep the original, to optimize it again without relinking. Move it, as
    # it is several gigabytes large with debug info.
    if not bolt.is_bolted(bolt.libxul):
        if bolt.is_hacked(bolt.libxul):
            print(f"{bolt.libxul} was post-processed by relrhack; relink it.")
            return 1
        os.replace(bolt.libxul, bolt.original)
    elif not os.path.exists(bolt.original):
        print(f"{bolt.libxul} is already optimized and {bolt.original} is missing.")
        return 1

    optimized = bolt.libxul + ".bolt"
    try:
        bolt.bolt(
            bolt.original,
            "-o",
            optimized,
            "-data",
            profile,
            *BOLT_OPTIONS,
            *(["-infer-stale-profile"] if profile.endswith(".yaml") else []),
            *([] if no_debug_info else ["-update-debug-sections"]),
            *_llvm_bolt_args(bolt_args),
        )
        bolt.hack(optimized)
        os.replace(optimized, bolt.libxul)
    finally:
        if not os.path.exists(bolt.libxul):
            os.replace(bolt.original, bolt.libxul)
        if os.path.exists(optimized):
            os.remove(optimized)
    print(f"{bolt.libxul} optimized with BOLT; original saved as {bolt.original}")
    return 0
