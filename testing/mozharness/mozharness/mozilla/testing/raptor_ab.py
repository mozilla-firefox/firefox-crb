# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Run raptor twice on one worker, against two builds or two browsers.

A perf test task lands on whichever worker happens to be free, so separate
profiling runs usually end up on different machines. This module runs both
tests on one machine and keeps their artifacts in separate subdirectories of
the blob upload dir and of the mozharness log dir (`base/` and `new/`).

For two Firefox builds, only the installer and breakpad symbols differ. For a
Windows Firefox versus Chromium-as-Release comparison, the task also fetches
the Chromium toolchain and runs each browser with its own profiling arguments.

Perfherder ingests both runs' results. A run with its own installer gets an
`ab-<side>` extra option, so its results go into a separate series from those
of the push that the task runs on.

AB tasks run `raptor_ab_script.py` in place of `raptor_script.py`, with the
same arguments. It calls `run_ab_profiles`, which runs `raptor_script.py` once
per side as described by the environment below.

    RAPTOR_AB_CONFIG  JSON with an order and base/new run descriptions. A run
                      may override arguments, installer_url, symbols_url, and
                      task_label; omitted values use this task's own values.

Interleaved mode
----------------

With ``rounds`` in place of ``order``, the task runs that many pairs of short
rounds, one round of each side per pair. Each pair runs base then new or new
then base, with an even chance, so neither side always runs first. The two
rounds of a pair see the machine in nearly the same state, so slow drift
(temperature, background load) affects both sides equally. This is what
``./mach try perf --ab-same-device`` uses to compare two builds.

    rounds            The number of rounds of each side.
    round_perf_flags  PERF_FLAGS words added to every round, typically
                      ["page-cycles=5"] so that each round is short.
    base_wait_minutes How long to wait for the base build (default 60).

The base run may give ``base_revision`` and ``base_project`` in place of an
installer URL. The task then finds the base push's build with the same label
as its own build, waits for it to finish, and uses its installer and symbols.
This lets ``./mach try perf --ab-same-device`` push both revisions at once.

In interleaved mode, Perfherder does not ingest the rounds: one round's results
are not comparable to a normal task's. The task writes ``ab-comparison.json``
(see ``ab_stats.py``) and prints a summary in its log instead.
"""

import json
import os
import random
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

SYMBOLS_ARTIFACT = "target.crashreporter-symbols.zip"
DOWNLOAD_ATTEMPTS = 5
DOWNLOAD_RETRY_DELAY = 30

DEFAULT_ROOT_URL = "https://firefox-ci-tc.services.mozilla.com"
DEFAULT_BASE_WAIT_MINUTES = 60
BASE_POLL_SECONDS = 60
# Trees whose builds an interleaved task on try may run. All of them are at
# least as trusted as try.
BASE_PROJECTS = ("try", "autoland", "mozilla-central")
ARTIFACT_URL = re.compile(
    r"/task/(?P<task_id>[A-Za-z0-9_-]{22})(?:/runs/\d+)?/artifacts/(?P<artifact>.+)$"
)
# The Treeherder log parser ingests lines with this marker. Interleaved rounds
# rename it so that only ab-comparison.json carries their results.
PERFHERDER_MARKER = "PERFHERDER_DATA:"
HIDDEN_PERFHERDER_MARKER = "AB_ROUND_RESULTS:"


def log(message):
    print(f"raptor-ab: {message}", flush=True)


def download(url, dest):
    for attempt in range(1, DOWNLOAD_ATTEMPTS + 1):
        log(f"downloading {url} -> {dest} (attempt {attempt})")
        try:
            with urllib.request.urlopen(url, timeout=120) as response:
                with open(dest, "wb") as fh:
                    shutil.copyfileobj(response, fh)
        except Exception as e:
            log(f"download failed: {e}")
            if attempt == DOWNLOAD_ATTEMPTS:
                raise
            time.sleep(DOWNLOAD_RETRY_DELAY)
        else:
            log(f"downloaded {dest.stat().st_size} bytes")
            return


def run_raptor(
    run, side, log_name=None, perf_flags=(), hide_perfherder=False, cache_dir=None
):
    """Run one side with its mozharness arguments and installer.

    With a cache_dir, the virtualenv and each side's conditioned profile live
    there instead of in the work dir, which every run clobbers, so later
    rounds reuse what the first round of each side built.
    """
    env = os.environ.copy()
    extra_config = json.loads(env.get("EXTRA_MOZHARNESS_CONFIG", "{}"))
    # mozharness deletes the log files it finds in its log dir when it starts.
    extra_config["log_dir"] = os.path.join(
        extra_config.get("log_dir", "logs"), log_name or side
    )
    if cache_dir:
        extra_config["virtualenv_path"] = os.path.join(cache_dir, "venv")
        env["RAPTOR_CONDPROF_CACHE_DIR"] = os.path.join(cache_dir, "condprof", side)
    if perf_flags:
        env["PERF_FLAGS"] = " ".join([env.get("PERF_FLAGS", ""), *perf_flags]).strip()
    if run.get("installer_url"):
        extra_config["installer_url"] = run["installer_url"]
    env["EXTRA_MOZHARNESS_CONFIG"] = json.dumps(extra_config, sort_keys=True)

    arguments = run.get("arguments")
    if arguments is None:
        arguments = sys.argv[1:]
    else:
        fetches_dir = env["MOZ_FETCHES_DIR"]
        arguments = [arg.replace("$MOZ_FETCHES_DIR", fetches_dir) for arg in arguments]
    if run.get("installer_url"):
        arguments = [*arguments, f"--perfherder-extra-option=ab-{side}"]
    if run.get("task_label"):
        env["RAPTOR_TASK_LABEL"] = run["task_label"]
    raptor_script = os.path.join(os.path.dirname(sys.argv[0]), "raptor_script.py")
    command = [sys.executable, "-u", raptor_script, *arguments]
    log(f"running {side}: {' '.join(command)}")

    if not hide_perfherder:
        return subprocess.call(command, env=env)

    process = subprocess.Popen(
        command,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        errors="replace",
        bufsize=1,
    )
    for line in process.stdout:
        sys.stdout.write(line.replace(PERFHERDER_MARKER, HIDDEN_PERFHERDER_MARKER))
        sys.stdout.flush()
    return process.wait()


def collect_artifacts(blob_upload_dir, destination):
    """Set a run's artifacts aside; the next run clobbers the work dir."""
    try:
        if not blob_upload_dir.is_dir():
            log(f"no artifacts at {blob_upload_dir}")
            return
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(blob_upload_dir), str(destination))
        log(f"moved artifacts to {destination}")
    except OSError as e:
        # Never let this hide why the run itself failed.
        log(f"could not collect artifacts: {e}")


def run_ab_profiles():
    config = json.loads(os.environ["RAPTOR_AB_CONFIG"])
    if "rounds" in config:
        return run_interleaved(config)
    runs = config["runs"]
    order = config["order"]
    if sorted(order) != ["base", "new"] or set(runs) != {"base", "new"}:
        log(f"invalid AB run configuration: {config!r}")
        return 1
    extra_config = json.loads(os.environ.get("EXTRA_MOZHARNESS_CONFIG", "{}"))
    current_installer_url = extra_config.get("installer_url")
    if not current_installer_url:
        log("EXTRA_MOZHARNESS_CONFIG has no installer_url")
        return 1

    fetches_dir = Path(os.environ["MOZ_FETCHES_DIR"]).resolve()
    symbols_in_place = fetches_dir / SYMBOLS_ARTIFACT
    if not symbols_in_place.is_file():
        log(f"{symbols_in_place} is missing")
        return 1
    swap_symbols = any(run.get("symbols_url") for run in runs.values())
    if swap_symbols:
        symbols_stash = fetches_dir / "ab-symbols"
        symbols_stash.mkdir(exist_ok=True)
        os.replace(symbols_in_place, symbols_stash / "current.zip")
        for side, run in runs.items():
            if run.get("symbols_url"):
                download(run["symbols_url"], symbols_stash / f"{side}.zip")

    blob_upload_dir = Path("build/blobber_upload_dir").resolve()
    staging_dir = Path("ab-results").resolve()

    exit_code = 0
    completed = []
    for side in order:
        run = runs[side]
        log(f"===== {side}: {run['description']}")
        if swap_symbols:
            symbol_name = f"{side}.zip" if run.get("symbols_url") else "current.zip"
            os.replace(symbols_stash / symbol_name, symbols_in_place)
        try:
            exit_code = run_raptor(run, side)
        finally:
            if swap_symbols and symbols_in_place.is_file():
                os.replace(symbols_in_place, symbols_stash / symbol_name)
            collect_artifacts(blob_upload_dir, staging_dir / side)
        log(f"===== {side} finished with exit code {exit_code}")
        if exit_code != 0:
            log(f"skipping the remaining run(s) because {side} failed")
            break
        completed.append(side)

    if swap_symbols and (symbols_stash / "current.zip").is_file():
        os.replace(symbols_stash / "current.zip", symbols_in_place)

    # Reassemble what the worker uploads as public/test_info. The runs clobber
    # the work dir, so this has to happen after the last one.
    blob_upload_dir.mkdir(parents=True, exist_ok=True)
    for side in order:
        if (staging_dir / side).is_dir():
            shutil.move(str(staging_dir / side), str(blob_upload_dir / side))

    summary = {
        "order": order,
        "completed": completed,
        "runs": {
            side: {
                "browser": runs[side]["browser"],
                "installer_url": (
                    runs[side].get("installer_url", current_installer_url)
                    if runs[side]["browser"] == "firefox"
                    else None
                ),
                "description": runs[side]["description"],
            }
            for side in order
        },
    }
    (blob_upload_dir / "ab-summary.json").write_text(
        json.dumps(summary, indent=2, sort_keys=True), encoding="utf-8"
    )
    log(f"summary: {json.dumps(summary, sort_keys=True)}")

    return exit_code


def root_url():
    return os.environ.get("TASKCLUSTER_ROOT_URL", DEFAULT_ROOT_URL).rstrip("/")


def get_json(url):
    """Fetch JSON. Return None for a 404, which means "not there yet"."""
    for attempt in range(1, DOWNLOAD_ATTEMPTS + 1):
        try:
            with urllib.request.urlopen(url, timeout=60) as response:
                return json.load(response)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            log(f"GET {url} failed: {e}")
        except Exception as e:
            log(f"GET {url} failed: {e}")
        if attempt == DOWNLOAD_ATTEMPTS:
            raise Exception(f"Could not fetch {url}")
        time.sleep(DOWNLOAD_RETRY_DELAY)


def wait_for(description, fetch, deadline):
    """Call fetch() until it returns something, or fail at the deadline."""
    while True:
        value = fetch()
        if value is not None:
            return value
        if time.monotonic() > deadline:
            raise Exception(f"Gave up waiting for {description}")
        log(f"waiting for {description}")
        time.sleep(BASE_POLL_SECONDS)


def resolve_base_run(run, current_installer_url, wait_minutes):
    """Give a base run that names a revision its installer and symbols URLs.

    The task's own installer comes from a build task in this push. The base
    push has a build task with the same label, which the base push's decision
    task lists in label-to-taskid.json.
    """
    project = run.get("base_project", "try")
    revision = run["base_revision"]
    if project not in BASE_PROJECTS:
        raise Exception(f"Base builds from {project} are not allowed")
    if not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise Exception(f"{revision!r} is not a full revision hash")

    match = ARTIFACT_URL.search(current_installer_url)
    if not match:
        raise Exception(f"Cannot find the build task in {current_installer_url}")
    build_task_id, installer_artifact = match.group("task_id", "artifact")
    root = root_url()
    queue = f"{root}/api/queue/v1"
    build_label = get_json(f"{queue}/task/{build_task_id}")["metadata"]["name"]

    deadline = time.monotonic() + wait_minutes * 60
    index_path = f"gecko.v2.{project}.revision.{revision}.taskgraph.decision"
    decision = wait_for(
        f"the decision task of {revision[:12]} on {project}",
        lambda: get_json(f"{root}/api/index/v1/task/{index_path}"),
        deadline,
    )
    label_to_taskid = wait_for(
        "label-to-taskid.json of the base push",
        lambda: get_json(
            f"{queue}/task/{decision['taskId']}/artifacts/public/label-to-taskid.json"
        ),
        deadline,
    )
    base_task_id = label_to_taskid.get(build_label)
    if not base_task_id:
        raise Exception(f"The base push has no {build_label} task")

    def completed():
        state = get_json(f"{queue}/task/{base_task_id}/status")["status"]["state"]
        if state in ("failed", "exception"):
            raise Exception(f"The base build {base_task_id} is {state}")
        return state if state == "completed" else None

    wait_for(f"the base build {base_task_id}", completed, deadline)

    resolved = dict(run)
    resolved["installer_url"] = (
        f"{queue}/task/{base_task_id}/artifacts/{installer_artifact}"
    )
    symbols = [
        fetch
        for fetch in json.loads(os.environ.get("MOZ_FETCHES", "[]"))
        if fetch.get("artifact", "").endswith(SYMBOLS_ARTIFACT)
    ]
    if symbols:
        resolved["symbols_url"] = (
            f"{queue}/task/{base_task_id}/artifacts/{symbols[0]['artifact']}"
        )
    resolved.setdefault("description", f"{revision[:12]} ({project})")
    log(f"base build: {build_label} {base_task_id}")
    return resolved


def hide_round_results(round_dir):
    """Rename a round's Perfherder files so that nothing ingests them."""
    for path in round_dir.glob("perfherder-data*.json"):
        path.rename(
            path.with_name(path.name.replace("perfherder-data", "round-results"))
        )


def random_schedule(rounds, rng=random):
    """The run order: each pair of rounds is base, new or new, base."""
    schedule = []
    for _ in range(rounds):
        pair = ["base", "new"]
        rng.shuffle(pair)
        schedule += pair
    return schedule


def run_interleaved(config):
    """Run alternating rounds of both sides, then compare them."""
    from mozharness.mozilla.testing import ab_stats

    runs = dict(config["runs"])
    rounds = config["rounds"]
    if set(runs) != {"base", "new"} or not isinstance(rounds, int) or rounds < 1:
        log(f"invalid interleaved AB configuration: {config!r}")
        return 1
    schedule = random_schedule(rounds)
    log(f"schedule: {' '.join(schedule)}")
    perf_flags = config.get("round_perf_flags", [])
    extra_config = json.loads(os.environ.get("EXTRA_MOZHARNESS_CONFIG", "{}"))
    current_installer_url = extra_config.get("installer_url")
    if not current_installer_url:
        log("EXTRA_MOZHARNESS_CONFIG has no installer_url")
        return 1

    for side, run in runs.items():
        if run.get("base_revision") and not run.get("installer_url"):
            try:
                runs[side] = resolve_base_run(
                    run,
                    current_installer_url,
                    config.get("base_wait_minutes", DEFAULT_BASE_WAIT_MINUTES),
                )
            except Exception as e:
                log(f"could not find the {side} build: {e}")
                return 1

    # Symbols only matter for profiles and crash stacks. Most perf tasks don't
    # fetch them, so swap them only when this task has some.
    fetches_dir = Path(os.environ.get("MOZ_FETCHES_DIR", "fetches")).resolve()
    symbols_in_place = fetches_dir / SYMBOLS_ARTIFACT
    swap_symbols = symbols_in_place.is_file() and any(
        run.get("symbols_url") for run in runs.values()
    )
    if swap_symbols:
        symbols_stash = fetches_dir / "ab-symbols"
        symbols_stash.mkdir(exist_ok=True)
        os.replace(symbols_in_place, symbols_stash / "current.zip")
        for side, run in runs.items():
            if run.get("symbols_url"):
                download(run["symbols_url"], symbols_stash / f"{side}.zip")

    blob_upload_dir = Path("build/blobber_upload_dir").resolve()
    staging_dir = Path("ab-results").resolve()
    cache_dir = Path("ab-cache").resolve()

    exit_code = 0
    completed = []
    rounds = []
    count = {"base": 0, "new": 0}
    for side in schedule:
        count[side] += 1
        name = f"{side}-{count[side]}"
        run = runs[side]
        log(f"===== round {name}: {run.get('description', side)}")
        if swap_symbols:
            symbol_name = f"{side}.zip" if run.get("symbols_url") else "current.zip"
            os.replace(symbols_stash / symbol_name, symbols_in_place)
        round_dir = staging_dir / side / f"round-{count[side]}"
        try:
            exit_code = run_raptor(
                run,
                side,
                log_name=name,
                perf_flags=perf_flags,
                hide_perfherder=True,
                cache_dir=str(cache_dir),
            )
        finally:
            if swap_symbols and symbols_in_place.is_file():
                os.replace(symbols_in_place, symbols_stash / symbol_name)
            collect_artifacts(blob_upload_dir, round_dir)
            if round_dir.is_dir():
                hide_round_results(round_dir)
        log(f"===== round {name} finished with exit code {exit_code}")
        if exit_code != 0:
            log(f"skipping the remaining rounds because {name} failed")
            break
        completed.append(name)
        results_file = round_dir / "round-results.json"
        if results_file.is_file():
            rounds.append((side, ab_stats.load_results(results_file)))
        else:
            log(f"round {name} wrote no results")

    if swap_symbols and (symbols_stash / "current.zip").is_file():
        os.replace(symbols_stash / "current.zip", symbols_in_place)

    blob_upload_dir.mkdir(parents=True, exist_ok=True)
    for side in ("base", "new"):
        if (staging_dir / side).is_dir():
            shutil.move(str(staging_dir / side), str(blob_upload_dir / side))

    comparison = ab_stats.compare(rounds)
    summary = {
        "schedule": schedule,
        "completed": completed,
        "round_perf_flags": perf_flags,
        "runs": {
            side: {
                "description": runs[side].get("description", side),
                "installer_url": runs[side].get("installer_url", current_installer_url),
            }
            for side in ("base", "new")
        },
    }
    (blob_upload_dir / "ab-summary.json").write_text(
        json.dumps(summary, indent=2, sort_keys=True), encoding="utf-8"
    )
    (blob_upload_dir / "ab-comparison.json").write_text(
        json.dumps(comparison, indent=2, sort_keys=True), encoding="utf-8"
    )
    log(f"summary: {json.dumps(summary, sort_keys=True)}")
    log("comparison (change of new against base, 95% interval, p-value):")
    for line in ab_stats.summary_lines(comparison):
        log(line)

    return exit_code
