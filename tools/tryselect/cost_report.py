# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

from __future__ import annotations

import json
import re
import sys
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_CEILING, Decimal, InvalidOperation
from math import ceil
from urllib.parse import parse_qs, quote, urlsplit

import requests

from . import cost_reference
from .costs import REFERENCE_URL, disk_cost_label, hardware_rates, print_table
from .disk_costs import historical_launches, layout_rate, load_launches, rate_history

TREEHERDER = "https://treeherder.mozilla.org"
TRY_API = f"{TREEHERDER}/api/project/try"
TASKCLUSTER = "https://firefox-ci-tc.services.mozilla.com/api"
DAILY_PRICES = f"{REFERENCE_URL}/spot-prices/daily"
REPORT_HISTORY_DAYS = 28
USER_AGENT = "Firefox mach try cost"
WORKER_PREAMBLE = re.compile(r"^\[taskcluster [^]]+\] Worker Type \([^)]+\) settings:$")
LOG_PREFIX = re.compile(r"^\[taskcluster [^]]+\] (.*)$")
WINDOWS = re.compile(r"(?:^|[/-])(?:win|windows)[0-9]")
MDC1_DEVICES = {
    r"(?:t-)?nuc(?:12|13)-[0-9]+": "NUC",
    r"macmini-(?:m4|r8)-[0-9]+": "Mac Mini",
    r"t-linux64-ms-[0-9]+": "Moonshot",
}
PUBLIC_DATA_ERRORS = (requests.RequestException, ValueError, KeyError, TypeError)
CENT = Decimal("0.01")
PRICE_PRECISION = Decimal("0.00000001")
GROUPED_ACTIONS = ("Action: Cancel Task", "Action: Retrigger")


def normalize_revision(value):
    value = value.strip()
    if value.startswith("https://"):
        url = urlsplit(value)
        query = parse_qs(url.query, keep_blank_values=True)
        revisions = query.get("revision", [])
        if (
            url.netloc != "treeherder.mozilla.org"
            or url.path.rstrip("/") != "/jobs"
            or query.get("repo") != ["try"]
            or len(revisions) != 1
        ):
            raise ValueError(
                "Expected a Treeherder jobs URL for a single Try revision."
            )
        value = revisions[0]

    if not re.fullmatch(r"[a-fA-F0-9]{12,40}", value):
        raise ValueError("Expected a Try revision of 12–40 hexadecimal characters.")
    return value.lower()


def fetch_json(url, **params):
    response = requests.get(
        url, params=params, headers={"User-Agent": USER_AGENT}, timeout=30
    )
    response.raise_for_status()
    return response.json()


def push_tasks(revision, push_id):
    jobs_url = f"{TRY_API}/jobs/"
    page_size = 1000
    jobs = fetch_json(jobs_url, push_id=push_id, count=page_size, offset=0)["results"]
    try:
        group = fetch_json(
            f"{TASKCLUSTER}/index/v1/task/gecko.v2.try.revision.{revision}.taskgraph.decision"
        )["taskId"]
    except requests.HTTPError as exc:
        if exc.response.status_code not in (404, 406):
            raise
        group = next(
            (
                job["task_id"]
                for job in jobs
                if job.get("job_type_name") == "Gecko Decision Task"
                and job.get("task_id")
            ),
            None,
        )
        if not group:
            raise ValueError("The Try decision task is not available yet.") from exc

    tasks = {}
    group_url = f"{TASKCLUSTER}/queue/v1/task-group/{quote(group, safe='')}/list"
    page = fetch_json(group_url)
    while True:
        tasks.update((task["status"]["taskId"], task) for task in page["tasks"])
        token = page.get("continuationToken")
        if not token:
            break
        page = fetch_json(group_url, continuationToken=token)

    offset = 0
    while True:
        for job in jobs:
            task_id = job.get("task_id")
            if task_id and task_id not in tasks:
                url = f"{TASKCLUSTER}/queue/v1/task/{quote(task_id, safe='')}"
                tasks[task_id] = {
                    "task": fetch_json(url),
                    "status": fetch_json(f"{url}/status")["status"],
                }
        if len(jobs) < page_size:
            break
        offset += len(jobs)
        jobs = fetch_json(jobs_url, push_id=push_id, count=page_size, offset=offset)[
            "results"
        ]
    return tasks.values()


def worker_settings(log):
    lines = iter(log.splitlines())
    for line in lines:
        if WORKER_PREAMBLE.fullmatch(line):
            preamble = []
            for entry in lines:
                match = LOG_PREFIX.fullmatch(entry)
                if not match:
                    break
                preamble.append(match[1])
                try:
                    settings = json.loads("\n".join(preamble))
                except json.JSONDecodeError:
                    continue
                return settings if isinstance(settings, dict) else {}
            break
    return {}


def run_placement(task, run):
    definition = task["task"]
    if definition["provisionerId"] == "releng-hardware":
        if run.get("workerGroup") != "mdc1":
            return None
        worker_id = run.get("workerId") or ""
        for pattern, device in MDC1_DEVICES.items():
            if re.fullmatch(pattern, worker_id):
                return "Hardware", device, None
        return None

    task_id = quote(task["status"]["taskId"], safe="")
    run_id = int(run["runId"])
    path = f"task/{task_id}/runs/{run_id}/artifacts/public/logs/live_backing.log"
    try:
        with requests.get(
            f"{TASKCLUSTER}/queue/v1/{path}",
            headers={"User-Agent": USER_AGENT, "Range": "bytes=0-65535"},
            timeout=15,
            stream=True,
        ) as response:
            response.raise_for_status()
            prefix = bytearray()
            for chunk in response.iter_content(chunk_size=65536):
                prefix.extend(chunk[: 65536 - len(prefix)])
                if len(prefix) == 65536:
                    break
            log = prefix.decode("utf-8", errors="replace")
    except (requests.RequestException, OSError):
        return None
    settings = worker_settings(log)
    region = settings.get("region")
    vm = settings.get("instance-type")
    if not isinstance(region, str) or not isinstance(vm, str) or not (region and vm):
        return None
    size = vm.rsplit("/", 1)[-1]
    if settings.get("project-id"):
        return "GCP", size, region.lower()
    pool_and_name = "/".join([definition["workerType"], definition["metadata"]["name"]])
    if settings.get("vm-id") and WINDOWS.search(pool_and_name):
        return "Azure", size, region.lower()
    return None


def daily_rates(day, index):
    if index is None:
        url = cost_reference.mach_artifact_url(cost_reference.SPOT, day)
    else:
        url = index.get(day.isoformat())
        path = re.escape(f"{DAILY_PRICES}/{day}/") + r"[0-9]+-[0-9]+/snapshot\.json"
        if not isinstance(url, str) or not re.fullmatch(path, url):
            return {}
    snapshot = fetch_json(url)
    if snapshot["date"] != day.isoformat():
        raise ValueError(f"Spot price snapshot does not match {day} UTC")
    rates = {}
    for provider, catalog in snapshot["providers"].items():
        for row in catalog["rates"]:
            rate = Decimal(row["usd_per_hour"])
            if not rate.is_finite() or rate < 0:
                raise ValueError("Invalid public Spot rate")
            rates[provider, row["machine_type"], row["region"]] = rate
    return rates


@dataclass
class RunCost:
    task: dict
    run: dict
    day: date | None = None
    seconds: Decimal | None = None
    placement: tuple[str, str, str | None] | None = None
    amount: Decimal | None = None
    disk_amount: Decimal | None = None


def is_signing_task(definition):
    return definition["provisionerId"] == "scriptworker-k8s" and (
        definition["workerType"].endswith("-signing")
        or "signing" in (definition.get("tags", {}).get("kind") or "").split("-")
    )


def count_runs(tasks):
    scheduled = actual = reruns = retriggered = 0
    for task in tasks:
        attempts = task["status"]["runs"]
        started = sum(bool(run.get("started")) for run in attempts)
        if (
            not started
            and attempts
            and attempts[-1].get("reasonResolved") == "canceled"
        ):
            continue
        scheduled += 1
        actual += started
        reruns += max(started - 1, 0)
        action = task["task"].get("tags", {}).get("action") or ""
        retriggered += bool(started and action.startswith("retrigger-"))
    return scheduled, actual, reruns, retriggered


def price_runs(tasks):
    runs = []
    signing = []
    canceled = 0
    for task in tasks:
        definition = task["task"]
        is_signing = is_signing_task(definition)
        for run in task["status"]["runs"]:
            if not run.get("started"):
                canceled += run.get("reasonResolved") == "canceled"
                continue
            entry = RunCost(task, run)
            (signing if is_signing else runs).append(entry)
            if not run.get("resolved"):
                continue
            start = datetime.fromisoformat(run["started"].replace("Z", "+00:00"))
            resolved = datetime.fromisoformat(run["resolved"].replace("Z", "+00:00"))
            elapsed = resolved - start
            if elapsed.days >= 0:
                entry.seconds = Decimal(elapsed // elapsed.resolution) / 1_000_000
                entry.day = start.astimezone(timezone.utc).date()

    index = None
    if not cost_reference.uses_taskcluster():
        try:
            index = fetch_json(f"{DAILY_PRICES}/history.json")["snapshots"]
        except PUBLIC_DATA_ERRORS:
            index = {}
        if not isinstance(index, dict):
            index = {}
    prices = {}
    for day in sorted({entry.day for entry in runs if entry.day is not None}):
        try:
            prices[day] = daily_rates(day, index)
        except (*PUBLIC_DATA_ERRORS, InvalidOperation):
            prices[day] = {}

    eligible = [
        entry
        for entry in runs
        if entry.day is not None
        and (prices[entry.day] or entry.run.get("workerGroup") == "mdc1")
    ]
    cloud_pools = {
        worker_pool_id(entry)
        for entry in eligible
        if entry.task["task"]["provisionerId"] != "releng-hardware"
    }
    use_taskcluster = cost_reference.uses_taskcluster()
    launches = load_launches(cloud_pools) if cloud_pools and not use_taskcluster else {}
    daily_launches = {}
    disk_prices = {}
    devices = {}
    with ThreadPoolExecutor(max_workers=8) as pool:
        placements = pool.map(
            run_placement,
            (entry.task for entry in eligible),
            (entry.run for entry in eligible),
        )
        for entry, placement in zip(eligible, placements, strict=True):
            if placement is None:
                continue
            entry.placement = placement
            provider, size, region = placement
            if provider == "Hardware":
                year = entry.day.year
                if year not in devices:
                    devices[year] = hardware_rates(year)
                rate = devices[year].get(size)
            else:
                compute_size = size.removesuffix("-lssd") if provider == "GCP" else size
                rate = prices[entry.day].get((provider, compute_size, region))
                if use_taskcluster and rate is not None:
                    if entry.day not in daily_launches:
                        daily_launches[entry.day] = historical_launches(
                            entry.day, cloud_pools
                        )
                    launches = daily_launches[entry.day]
                layouts = launches.get(worker_pool_id(entry), {})
                if rate is not None and (size, region) in layouts:
                    if provider not in disk_prices:
                        disk_prices[provider] = rate_history(provider, prices)
                    disk_rate = layout_rate(
                        layouts, disk_prices[provider].get(entry.day, {}), size, region
                    )
                    if disk_rate is not None:
                        entry.disk_amount = (entry.seconds * disk_rate / 3600).quantize(
                            PRICE_PRECISION
                        )
            if rate is not None:
                entry.amount = (entry.seconds * rate / 3600).quantize(PRICE_PRECISION)
                if entry.disk_amount is not None:
                    entry.amount += entry.disk_amount
    return runs, prices, canceled, signing


def known_cost(runs):
    amounts = [entry.amount for entry in runs if entry.amount is not None]
    if not amounts:
        return "Not determined", 0
    total = sum(amounts).quantize(CENT, rounding=ROUND_CEILING)
    return f"${total:,.2f} USD", len(amounts)


def run_status(entry):
    if entry.run.get("reasonResolved") == "canceled":
        return "Canceled"
    return (entry.run.get("state") or "Unknown").capitalize()


def task_type(entry):
    definition = entry.task["task"]
    tags = definition.get("tags", {})
    kind = tags.get("kind") or ""
    suite = tags.get("test-suite") or definition.get("extra", {}).get("suite", "")
    test_type = tags.get("test-type") or ""
    if kind == "action-callback":
        return "Action"
    if kind == "decision-task":
        return "Orchestration"
    if "signing" in kind.split("-"):
        return "Signing"
    if kind == "generate-profile":
        return "Profile generation"
    if kind in ("build", "instrumented-build"):
        return "Build"
    if kind.startswith("repackage"):
        return "Packaging"
    if (
        kind == "browsertime"
        or test_type in ("raptor", "talos")
        or suite in ("raptor", "talos")
    ):
        return "Performance test"
    if kind == "source-test" or suite == "xpcshell":
        return "Unit/source test"
    if suite == "marionette-integration":
        return "Integration test"
    if suite in (
        "mochitest-webgl1-core",
        "mochitest-webgl2-core",
        "web-platform-tests-reftest",
    ):
        return "Graphics/rendering test"
    if suite in ("mochitest-media", "mochitest-browser-media"):
        return "Media test"
    if suite in ("mochitest-plain", "mochitest-browser-chrome", "mochitest-chrome"):
        return "Functional/browser test"
    # shortcut: map known kinds/suites only, extend as other suites are inspected.
    return "Other/unknown"


def worker_time(seconds):
    return str(timedelta(seconds=ceil(seconds))) if seconds is not None else "Unknown"


def push_elapsed_time(push_timestamp, tasks, *, now=None):
    try:
        start = datetime.fromtimestamp(push_timestamp, tz=timezone.utc)
    except (OSError, OverflowError, TypeError, ValueError):
        return "Unknown"

    statuses = [task["status"] for task in tasks]
    active = any(
        status.get("state") in ("unscheduled", "pending", "running")
        for status in statuses
    )
    if active:
        end = now if now is not None else datetime.now(timezone.utc)
    else:
        end = None
        for status in statuses:
            for run in status["runs"]:
                resolved = run.get("resolved")
                if not isinstance(resolved, str):
                    continue
                try:
                    timestamp = datetime.fromisoformat(resolved.replace("Z", "+00:00"))
                except ValueError:
                    continue
                if timestamp.tzinfo and (end is None or timestamp > end):
                    end = timestamp
    if end is None or end < start:
        return "Unknown"
    elapsed = worker_time((end - start).total_seconds())
    return f"{elapsed} (so far)" if active else elapsed


def print_cost_breakdown(title, column, runs, group_by):
    groups = defaultdict(list)
    for entry in runs:
        groups[group_by(entry)].append(entry)
    rows = [(column, "Task runs", "Runs priced", "Worker time", "Known cost")]
    for name, entries in sorted(groups.items()):
        amount, priced = known_cost(entries)
        durations = [entry.seconds for entry in entries if entry.seconds is not None]
        rows.append((
            name,
            str(len(entries)),
            str(priced),
            worker_time(sum(durations) if durations else None),
            amount,
        ))
    print(f"\n{title}")
    print_table(rows, align_first="<")
    print()


def worker_pool_id(entry):
    definition = entry.task["task"]
    return entry.task["status"].get("taskQueueId") or (
        f"{definition['provisionerId']}/{definition['workerType']}"
    )


def print_details(runs, signing):
    groups = defaultdict(list)
    actions = defaultdict(list)
    sections = defaultdict(list)
    headers = (
        "Task",
        "Run",
        "Worker pool",
        "Provider / region / VM or device",
        "Runtime",
        "Cost (USD)",
        "Disk included",
    )
    for entry in sorted(
        [*runs, *signing],
        key=lambda entry: (
            entry.task["task"]["metadata"]["name"],
            entry.task["status"]["taskId"],
            entry.run["runId"],
        ),
    ):
        placement = entry.placement or ("Undetermined", None, None)
        provider, size, region = placement
        definition = entry.task["task"]
        is_signing = is_signing_task(definition)
        name = re.sub(r"[\x00-\x1f\x7f-\x9f]", " ", definition["metadata"]["name"])
        if not is_signing:
            groups[provider].append(entry)
            if name in GROUPED_ACTIONS:
                actions[name].append(entry)
                continue
        disk = disk_cost_label(entry.disk_amount, provider)
        sections[run_status(entry)].append((
            name,
            str(entry.run["runId"]),
            worker_pool_id(entry),
            "Signing"
            if is_signing
            else " / ".join(part for part in (provider, region, size) if part),
            worker_time(entry.seconds),
            "Signing cost TBD"
            if is_signing
            else (
                f"${entry.amount:.8f}" if entry.amount is not None else "Not determined"
            ),
            disk,
        ))

    subtotals = [("Provider", "Runs priced", "Known cost")]
    for provider, entries in sorted(groups.items()):
        total, priced = known_cost(entries)
        subtotals.append((provider, f"{priced}/{len(entries)}", total))
    print("\nCost by provider")
    print_table(subtotals, align_first="<")
    if actions:
        action_rows = [("Action", "Task runs", "Runs by status", "Known cost")]
        for name in GROUPED_ACTIONS:
            if name in actions:
                entries = actions[name]
                by_status = Counter(run_status(entry) for entry in entries)
                status_counts = ", ".join(
                    f"{status} {count}" for status, count in sorted(by_status.items())
                )
                action_rows.append((
                    name,
                    str(len(entries)),
                    status_counts,
                    known_cost(entries)[0],
                ))
        print("\nTask actions")
        print_table(action_rows, align_first="<")
    if sections:
        print("\nIndividual task runs")
        for status, rows in sorted(sections.items()):
            print(f"\n{status}")
            print_table([headers, *rows], align_first="<")


def report_start_day():
    return datetime.now(timezone.utc).date() - timedelta(days=REPORT_HISTORY_DAYS)


def run(revision, *, details=False):
    try:
        revision = normalize_revision(revision)
        pushes = fetch_json(f"{TRY_API}/push/", revision=revision)["results"]
        if len(pushes) != 1:
            raise ValueError(f"Expected one Try push, found {len(pushes)}.")
        push = pushes[0]
        try:
            push_day = datetime.fromtimestamp(
                push.get("push_timestamp"), tz=timezone.utc
            ).date()
        except (OSError, OverflowError, TypeError, ValueError):
            push_day = None
        earliest = report_start_day()
        if push_day is not None and push_day < earliest:
            raise ValueError(
                f"Try push date {push_day} UTC is outside the {REPORT_HISTORY_DAYS}-day "
                f"reporting window. Earliest supported date is {earliest} UTC."
            )
        revision = normalize_revision(push["revision"])
        print(f"Try push {TREEHERDER}/jobs?repo=try&revision={revision}", flush=True)
        tasks = push_tasks(revision, push["id"])
        scheduled, actual, reruns, retriggered = count_runs(tasks)
        runs, prices, canceled, signing = price_runs(tasks)
    except PUBLIC_DATA_ERRORS as exc:
        print(f"Could not analyze the Try push. {exc}", file=sys.stderr)
        return 1

    amount, priced = known_cost(runs)
    print(f"Total known cost - {amount}")
    print(f"Push elapsed time — {push_elapsed_time(push.get('push_timestamp'), tasks)}")
    print(f"Scheduled runs: {scheduled}. Actual runs: {actual}. Reruns: {reruns}.")
    if retriggered:
        print(f"Retriggered tasks that ran: {retriggered}.")
    print(f"Priced {priced}/{len(runs)} task runs.")
    cloud_runs = [
        entry
        for entry in runs
        if entry.placement and entry.placement[0] in ("Azure", "GCP")
    ]
    if cloud_runs:
        disk_costs = [
            entry.disk_amount for entry in cloud_runs if entry.disk_amount is not None
        ]
        disk_total = f"${sum(disk_costs):.4f}" if disk_costs else "Unknown"
        print(
            f"Disk capacity included — {disk_total} "
            f"({len(disk_costs)}/{len(cloud_runs)} identified cloud runs)."
        )
        if disk_costs:
            print(
                "Disk estimate uses run-date worker configurations and disk rates."
                if cost_reference.uses_taskcluster()
                else "Disk estimate uses the current worker configuration and the run-date disk rates."
            )
    if signing:
        print(f"Signing cost TBD for {len(signing)} task runs.")
    if runs:
        print_cost_breakdown("Cost by status", "Status", runs, run_status)
        print_cost_breakdown("Cost by task type", "Task type", runs, task_type)
    if details and (runs or signing):
        print_details(runs, signing)
        print()
    used = ", ".join(str(day) for day, rates in sorted(prices.items()) if rates)
    missing = ", ".join(str(day) for day, rates in sorted(prices.items()) if not rates)
    if used:
        print(f"Public daily Spot snapshots available for {used} UTC.")
    if missing:
        print(f"No public daily Spot snapshot available for {missing} UTC.")
    if canceled:
        subject = "attempt was" if canceled == 1 else "attempts were"
        print(
            f"{canceled} task {subject} canceled before start and had no worker runtime."
        )
    return 0
