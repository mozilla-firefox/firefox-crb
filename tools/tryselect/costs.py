# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import csv
import os
import sys
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_CEILING, Decimal, InvalidOperation
from fractions import Fraction
from functools import partial
from math import ceil

import requests
import taskgraph

from . import cost_reference

# RelOps CI Inspector publishes the worker pool, Spot price, hardware rate,
# and task duration files to this public Azure Blob container. See the publisher
# and dataset documentation at https://github.com/mozilla-platform-ops/relops-ci-inspector.
REFERENCE_URL = "https://safxciinspectordata.blob.core.windows.net/reference-data"
# Hardware rates use a stable file URL. The other datasets use a dated index.
HARDWARE_RATES_URL = f"{REFERENCE_URL}/hardware-costs/hardware-costs.json"
ESTIMATE_DATASET = "spot-prices/averages/estimate"
ESTIMATE_FILENAME = "estimate-reference.json.gz"

# shortcut: verified MDC1 pools, update when pool assignments change.
HARDWARE_DEVICES = {
    "releng-hardware/gecko-1-b-osx-1015": "Mac Mini",
    "releng-hardware/gecko-1-b-osx-arm64": "Mac Mini",
    "releng-hardware/gecko-t-linux-netperf-2404": "Moonshot",
    "releng-hardware/gecko-t-linux-talos-2404": "Moonshot",
    "releng-hardware/gecko-t-osx-1015-r8": "Mac Mini",
    "releng-hardware/gecko-t-osx-1400-r8": "Mac Mini",
    "releng-hardware/gecko-t-osx-1500-m4": "Mac Mini",
    "releng-hardware/gecko-t-osx-2700-m4": "Mac Mini",
    "releng-hardware/win11-64-24h2-hw": "NUC",
    "releng-hardware/win11-64-24h2-hw-ref": "NUC",
}


def reference_file(dataset, filename):
    # The publisher updates latest.json after the dated files have uploaded.
    base = f"{REFERENCE_URL}/{dataset}"
    response = requests.get(f"{base}/latest.json", timeout=10)
    response.raise_for_status()
    index = response.json()
    day = date.fromisoformat(index["date"])
    url = index["files"][filename]
    if (
        not isinstance(url, str)
        or not url.startswith(f"{base}/{day}/")
        or not url.endswith(f"/{filename}")
    ):
        raise ValueError(f"Unexpected download URL for {filename}")
    response = requests.get(url, timeout=10)
    response.raise_for_status()
    return day, response


def load_estimate_reference():
    if not cost_reference.uses_taskcluster():
        _, response = reference_file(ESTIMATE_DATASET, ESTIMATE_FILENAME)
        return response.json(parse_float=Decimal)

    today = datetime.now(timezone.utc).date()
    days = [None, *(today - timedelta(days=offset) for offset in range(7))]
    for day in days:
        response = requests.get(
            cost_reference.mach_artifact_url(cost_reference.BUNDLE, day), timeout=15
        )
        if response.status_code == 404 and not os.environ.get(
            "MACH_TRY_COST_TASKCLUSTER_INDEX"
        ):
            continue
        response.raise_for_status()
        reference = cost_reference.decode_json(response.content, parse_float=Decimal)
        reference_day = date.fromisoformat(reference["spot"]["date"])
        if day is not None and reference_day != day:
            continue
        if today - timedelta(days=6) <= reference_day <= today:
            return reference
    raise ValueError(
        "No Taskcluster cost estimate bundle available in the last seven days"
    )


def task_pool(task):
    definition = task.task
    return f"{definition['provisionerId']}/{definition['workerType']}"


def task_instances(task, pools):
    pool = task_pool(task)
    if task.task["provisionerId"] == "releng-hardware":
        return pool, "Hardware", [pool]
    reference = pools.get(pool, {})
    provider_id = reference.get("provider_id", "")
    sizes = reference.get("instance_types") or []
    if provider_id.startswith("azure"):
        return pool, "Azure", sizes
    if provider_id.endswith("-gcp"):
        return pool, "GCP", sizes
    return pool, "—", []


def pool_instance_counts(tasks, pools):
    # shortcut: equal shares per pool, use observed placement when available.
    counts = Counter()
    for task in tasks:
        pool, provider, sizes = task_instances(task, pools)
        if not sizes:
            counts[pool, "—", pool] += 1
        for size in sizes:
            counts[pool, provider, size] += Fraction(1, len(sizes))
    return counts


def estimated_disk_rates(instances, reference):
    from .disk_costs import ERRORS, average_rate, parse_launches, parse_rates

    layouts = {}
    feeds = {}
    rates = {}
    for pool, provider, size in instances:
        launch = reference["launch_configs"].get(pool)
        if not launch or provider not in ("Azure", "GCP"):
            continue
        if provider not in feeds:
            try:
                snapshot = reference["disk_prices"][provider.lower()]
                day = date.fromisoformat(snapshot["date"])
                feeds[provider] = parse_rates(snapshot, provider, day)
            except ERRORS:
                feeds[provider] = {}
        if pool not in layouts:
            layouts[pool] = parse_launches(provider, launch["configs"])
        rate = average_rate(layouts[pool], feeds[provider], size)
        if rate is not None:
            rates[pool, size] = rate
    return rates


def average_rates(csv_text):
    rows = csv.DictReader(csv_text.splitlines())
    columns = {"Provider", "Instance type", "Average USD/hour"}
    if not columns.issubset(rows.fieldnames or []):
        raise ValueError("Unexpected weekly Spot pricing columns")
    rates = {}
    for row in rows:
        rate = Decimal(row["Average USD/hour"])
        if not rate.is_finite() or rate < 0:
            raise ValueError("Invalid weekly Spot price")
        rates[row["Provider"], row["Instance type"]] = rate
    return rates


def hardware_rates(year=None, *, data=None):
    try:
        if data is None:
            url = (
                cost_reference.mach_artifact_url(cost_reference.HARDWARE)
                if cost_reference.uses_taskcluster()
                else HARDWARE_RATES_URL
            )
            response = requests.get(url, timeout=10)
            response.raise_for_status()
            data = response.json()
        if data["schema_version"] != 1:
            return {}
        year = str(year or datetime.now(timezone.utc).year)
        entries = data["usd_per_device_hour"][year]
        if not isinstance(entries, dict):
            return {}
    except (requests.RequestException, KeyError, TypeError, ValueError):
        return {}

    rates = {}
    for device, value in entries.items():
        if not isinstance(value, str):
            continue
        try:
            rate = Decimal(value)
        except InvalidOperation:
            continue
        if rate.is_finite() and rate >= 0:
            rates[device] = rate
    return rates


def spot_rate(rates, provider, size):
    if provider == "GCP":
        size = size.removesuffix("-lssd")
    return rates.get((provider, size))


def task_durations(tasks, data):
    try:
        window_end = date.fromisoformat(data["window_end"])
        rows = data["tasks"]
        if data["schema_version"] != 1 or not isinstance(rows, list):
            return None, {}, {}
    except (requests.RequestException, ValueError, KeyError, TypeError):
        return None, {}, {}

    pools = {label: task_pool(task) for label, task in tasks.items()}
    durations = {}
    queue_times = {}
    for row in rows:
        try:
            label = row["name"]
            seconds = row["mean_duration_seconds"]
            if label not in pools or row["worker_pool"] != pools[label]:
                continue
            if isinstance(seconds, bool) or not isinstance(seconds, (int, Decimal)):
                continue
            seconds = Decimal(seconds)
            if seconds.is_finite() and 0 < seconds < timedelta.max.total_seconds():
                durations[label] = seconds
                queue = row.get("mean_queue_seconds")
                if type(queue) in (int, Decimal):
                    queue = Decimal(queue)
                    if queue.is_finite() and 0 <= queue < timedelta.max.total_seconds():
                        queue_times[label] = queue
        except (ValueError, TypeError, KeyError, InvalidOperation):
            continue
    return window_end, durations, queue_times


def critical_path_seconds(graph, durations, queue_times):
    finish = {}
    dependencies = graph.graph.links_dict()
    for task_id in graph.graph.visit_postorder():
        label = graph.tasks[task_id].label
        ready = max((finish[dep] for dep in dependencies[task_id]), default=0)
        finish[task_id] = ready + durations.get(label, 0) + queue_times.get(label, 0)
    return max(finish.values(), default=0)


def disk_cost_label(amount, provider):
    if amount:
        return f"${amount:.8f}"
    if amount is None and provider in ("Azure", "GCP"):
        return "Unknown"
    return "—"


def show_task_costs(
    graph,
    tasks,
    pools,
    rates,
    device_rates,
    show_breakdown,
    scope,
    price_day,
    *,
    summary_only=False,
    disk_rates=None,
    breakdown_rows=None,
    task_history=None,
):
    disk_rates = disk_rates or {}
    window_end, durations, queue_times = task_durations(tasks, task_history)
    rows = [("Task", "Worker pool", "Avg. runtime", "Est. cost (USD)")]
    runtime_groups = {
        "Cloud compute time": [],
        "Hardware time": [],
        "Undetermined worker time": [],
    }
    costs = {}
    for label, task in sorted(tasks.items()):
        seconds = durations.get(label)
        pool, provider, sizes = task_instances(task, pools)
        if provider == "Hardware":
            time_group = "Hardware time"
            hourly = [device_rates.get(HARDWARE_DEVICES.get(pool))]
        else:
            time_group = (
                "Undetermined worker time" if provider == "—" else "Cloud compute time"
            )
            hourly = []
            for size in sizes:
                rate = spot_rate(rates, provider, size)
                hourly.append(
                    None if rate is None else rate + disk_rates.get((pool, size), 0)
                )
        runtime_groups[time_group].append(seconds)
        amount = None
        if seconds is not None and hourly and None not in hourly:
            amount = seconds * sum(hourly) / (3600 * len(hourly))
            costs[label] = amount
        if show_breakdown is not False or breakdown_rows is not None:
            runtime = (
                "Unknown" if seconds is None else str(timedelta(seconds=ceil(seconds)))
            )
            cost = "Unknown" if amount is None else f"${amount:.8f}"
            rows.append((label, pool, runtime, cost))

    if breakdown_rows is not None:
        breakdown_rows.extend(rows)
    estimate = format_estimate(costs, tasks)
    if summary_only:
        print(f"Estimated cost — {estimate} ({len(tasks)} new tasks, one run each)")
        return costs
    print(f"Best effort cost estimate — {estimate}")

    time_rows = []
    for label, samples in runtime_groups.items():
        known = [seconds for seconds in samples if seconds is not None]
        time_rows.append((label, ceil(sum(known)), len(known), len(samples)))

    worker_time = "Unknown"
    if durations:
        duration = timedelta(seconds=sum(seconds for _, seconds, _, _ in time_rows))
        worker_time = f"{duration} total worker time"
    print(
        f"Best effort task time estimate — {worker_time}"
        f" ({len(durations)}/{len(tasks)} tasks)"
    )
    elapsed = "Unknown"
    if durations:
        seconds = critical_path_seconds(graph, durations, queue_times)
        elapsed = str(timedelta(seconds=ceil(seconds)))
        if len(durations) < len(tasks):
            elapsed += " (partial)"
    print(f"Best effort elapsed time estimate — {elapsed}")
    for label, seconds, timed, count in time_rows:
        if not count:
            if label != "Undetermined worker time":
                print(f"{label} — 0:00:00 (0 tasks)")
            continue
        duration = str(timedelta(seconds=seconds)) if timed else "Unknown"
        print(f"{label} — {duration} ({timed}/{count} tasks)")
    print(scope)
    if window_end is not None:
        print(f"Firefox CI task duration history through {window_end} UTC.")
    print(f"Firefox CI 7-day average Spot rates through {price_day} UTC.")
    print("One run per new task. Cloud VM sizes are weighted equally.")
    if show_breakdown is None and sys.stdin and sys.stdin.isatty():
        try:
            answer = input("Show the task breakdown? [y/N] ")
        except EOFError:
            answer = ""
        show_breakdown = answer.strip().lower() in ("y", "yes")
    if show_breakdown:
        print_task_breakdown(rows)
    return costs


def print_task_breakdown(rows):
    print("\nTask breakdown")
    print_table(rows, align_first="<")


def format_estimate(costs, labels):
    amounts = [costs[label] for label in labels if label in costs]
    if not amounts:
        return "Unknown" if labels else "$0.00"
    amount = sum(amounts).quantize(Decimal("0.01"), rounding=ROUND_CEILING)
    partial = " (partial)" if len(amounts) < len(labels) else ""
    return f"${amount:,.2f}{partial}"


def show_optimization(generator, tasks, costs, *, summary_only=False, tier1_only=False):
    from gecko_taskgraph.decision import PER_PROJECT_PARAMETERS
    from gecko_taskgraph.target_tasks import target_tasks_autoland
    from gecko_taskgraph.util.constants import TEST_KINDS

    target = generator.target_task_graph
    selected = generator.target_task_set.tasks
    parameters = generator.parameters
    if parameters["target_tasks_method"] != "try_tasks":
        print("\nCost optimization is available for standard fuzzy Try selections.")
        return

    autoland_parameters = PER_PROJECT_PARAMETERS["autoland"]
    # shortcut: filter the Try graph; generate an Autoland graph if branch-specific transforms matter.
    autoland = set(
        target_tasks_autoland(
            generator.full_task_graph,
            {
                **parameters,
                **autoland_parameters,
                "project": "autoland",
                "head_ref": autoland_parameters["head_git_ref"],
                "tasks_for": "github-push",
                "repository_type": "git",
                "hg_branch": "default",
                "backstop": False,
            },
            generator.graph_config,
        )
    )
    protected = set(parameters.get("do_not_optimize", []))
    if not tier1_only:
        protected.update(autoland)
    candidates = {}
    for label, task in selected.items():
        if label in protected or task.attributes.get("always_target"):
            continue
        tier = task.task.get("extra", {}).get("treeherder", {}).get("tier")
        if tier1_only:
            if tier != 1:
                candidates[label] = tier
        elif task.kind in TEST_KINDS and tier in (2, 3) and label in tasks:
            candidates[label] = tier

    roots = (set(selected) - candidates.keys()) | {
        label
        for label, task in target.tasks.items()
        if task.attributes.get("always_target")
    }
    needed = target.graph.transitive_closure(roots).nodes
    drop = candidates.keys() - needed
    if not drop:
        print("\nNo selected jobs could be dropped under this optimization rule.")
        return (sorted(selected), []) if summary_only else None

    avoided = (target.tasks.keys() - needed) & tasks.keys()
    remaining = tasks.keys() - avoided
    print(
        f"\nSuggested savings — {format_estimate(costs, avoided)} "
        f"({len(avoided)} fewer new tasks, including dependencies)"
    )
    print(
        f"After suggested drops — {format_estimate(costs, remaining)} ({len(remaining)} new tasks)"
    )
    if not any(
        task.kind in TEST_KINDS for label, task in selected.items() if label not in drop
    ):
        print("These drops would leave no explicitly selected tests.")
    labels = sorted(drop, key=lambda label: (-costs.get(label, -1), label))
    drops = []
    for label in labels:
        if tier1_only:
            explanation = (
                "Targeted on Autoland by default." if label in autoland else None
            )
        else:
            explanation = "Outside default Autoland coverage."
        drops.append((label, candidates[label], explanation))
    if summary_only:
        return sorted(set(selected) - drop), drops

    print("\nSuggested tests to drop")
    rows = [("Task", "Tier", "Est. cost (USD)", "Reason")]
    for label, tier, explanation in drops:
        rows.append((
            label,
            str(tier),
            format_estimate(costs, [label]),
            explanation or "—",
        ))
    print_table(rows, align_first="<")
    print(
        "Review these suggestions, then narrow your Try selection in fuzzy or by test path."
    )


def print_optimization_menu(optimization, details_option="3. See details"):
    print(f"\n1. Continue with optimization ({optimization})")
    print("2. Continue without optimization")
    print(details_option)
    print("4. Exit without pushing")


def group_drop_details(drops, selected_tasks):
    from .tasks import task_chunk_pattern

    groups = defaultdict(list)
    for label, tier, reason in drops:
        task = selected_tasks.get(label)
        if task is None or not label.rsplit("-", 1)[-1].isdigit():
            continue
        chunks = task.task.get("extra", {}).get("chunks", {})
        total = chunks if isinstance(chunks, int) else chunks.get("total", 1)
        if total > 1:
            groups[task_chunk_pattern(label, chunks), tier, reason, total].append(label)

    grouped_labels = {}
    for (pattern, _, _, total), labels in groups.items():
        if len(labels) == total:
            grouped_labels.update(dict.fromkeys(labels, pattern))
    return list(
        dict.fromkeys(
            (grouped_labels.get(label, label), tier, reason)
            for label, tier, reason in drops
        )
    )


def choose_estimate_action(review_optimization, rows=None):
    details_seen = False
    while True:
        print("\n1. Review cost optimization")
        print("2. Continue with the original selection")
        print("3. See details" + (" (already shown)" if details_seen else ""))
        print("4. Exit without pushing")
        print("5. Optimize for cost and push")
        try:
            choice = input("Enter 1, 2, 3, 4, or 5: ").strip()
        except EOFError:
            choice = "4"
        if choice == "1":
            return review_optimization()
        if choice == "2":
            return 0
        if choice == "3" and not details_seen:
            details_seen = True
            if rows:
                print_task_breakdown(rows)
            else:
                print("No per-task estimates available.")
            continue
        if choice == "4":
            print("Try push canceled.")
            return 1
        if choice == "5":
            return review_optimization(accept=True)
        print("Invalid choice.")


def choose_cost_optimization(
    try_task_config, suggestion=None, *, selected_tasks=None, accept=False
):
    if accept:
        if suggestion is None:
            print("Cost optimization unavailable. Try push canceled.", file=sys.stderr)
            return 1
        tasks, drops = suggestion
        if not drops:
            print("Keeping the original Try selection.")
            return 0
        if not tasks:
            print(
                "Optimization would leave no selected jobs. Try push canceled.",
                file=sys.stderr,
            )
            return 1
        try_task_config["parameters"]["try_task_config"]["tasks"] = tasks
        print(
            f"Applying cost optimization. Dropping {len(drops)} of the selected jobs."
        )
        return 0

    if suggestion is not None and not suggestion[1]:
        suggestion = None
    if suggestion is None:
        optimization = "unavailable"
    else:
        tasks, drops = suggestion
        optimization = f"drop {len(drops)} selected jobs"

    print_optimization_menu(optimization)
    details_seen = False
    while True:
        prompt = (
            "Enter 1 (optimize), 2 (without optimization), or 4 (exit): "
            if details_seen
            else "Enter 1, 2, 3, or 4: "
        )
        try:
            choice = input(prompt).strip()
        except EOFError:
            choice = "4"
        if choice == "1" and suggestion is not None:
            try_task_config["parameters"]["try_task_config"]["tasks"] = tasks
            return 0
        if choice == "2":
            return 0
        if choice == "3" and not details_seen:
            details_seen = True
            if suggestion is None:
                print("No suggested drops to show.")
            else:
                print("\nJobs that would be dropped")
                rows = [("Task", "Reason")]
                for label, tier, reason in group_drop_details(
                    drops, selected_tasks or {}
                ):
                    explanation = (
                        f"Tier {tier}" if tier in (2, 3) else "No Tier 1 classification"
                    )
                    if reason:
                        explanation += f". {reason}"
                    rows.append((label, explanation))
                print_table(rows, align_first="<")
            details_option = "3. See details"
            if (
                sys.stdout.isatty()
                and os.environ.get("TERM") != "dumb"
                and "NO_COLOR" not in os.environ
            ):
                details_option = f"\x1b[9m{details_option}\x1b[29m"
            print_optimization_menu(optimization, f"{details_option} (already shown)")
            continue
        if choice == "4":
            print("Try push canceled.")
            return 1
        if choice == "1":
            print("No optimization is available.")
        else:
            print("Invalid choice.")


def show_costs(
    param_spec,
    try_task_config,
    with_estimate=None,
    *,
    allow_cost_prompt=False,
    optimize=False,
    before_push=False,
    show_estimates=False,
    continue_after_estimate=False,
    accept_optimization=False,
    tier1_only=False,
):
    from gecko_taskgraph.decision import PER_PROJECT_PARAMETERS
    from taskcluster.exceptions import TaskclusterFailure
    from taskgraph.generator import TaskGraphGenerator
    from taskgraph.parameters import parameters_loader

    from .tasks import build

    choose_optimization = partial(
        choose_cost_optimization, try_task_config, accept=accept_optimization
    )

    estimate_menu = show_estimates and not (
        continue_after_estimate or accept_optimization
    )

    def choose_when_unavailable(suggestion=None):
        if continue_after_estimate:
            return 0
        if estimate_menu:
            return choose_estimate_action(partial(choose_optimization, suggestion))
        return choose_optimization(suggestion)

    overrides = {
        **PER_PROJECT_PARAMETERS["try"],
        "project": "try",
        "level": "1",
        **try_task_config["parameters"],
        "filters": ["target_tasks_method"],
        "try_mode": "try_task_config",
    }
    generator = TaskGraphGenerator(
        root_dir=os.path.join(build.topsrcdir, "taskcluster"),
        parameters=parameters_loader(param_spec, strict=False, overrides=overrides),
        enable_verifications=False,
    )
    # Full generation reads Firefox CI's published manifest timings and live Taskcluster index.
    fast = taskgraph.fast
    taskgraph.fast = False  # Fast selection skips computing the indexes used for reuse.
    try:
        print(
            "Generating the full Try task graph. This can take a few minutes on Windows.",
            file=sys.stderr,
            flush=True,
        )
        generator.target_task_graph
        print("Checking Taskcluster for reusable tasks...", file=sys.stderr, flush=True)
        graph = generator.morphed_task_graph
    except (TaskclusterFailure, requests.RequestException) as exc:
        print(
            f"Could not check Taskcluster reuse for the Try taskgraph: {exc}",
            file=sys.stderr,
        )
        return choose_when_unavailable() if before_push else 1
    finally:
        taskgraph.fast = fast

    satisfied = sum(
        task_id not in graph.tasks for task_id in generator.label_to_taskid.values()
    )
    tasks = {task.label: task for task in graph.tasks.values()}
    new_tasks = "task" if len(tasks) == 1 else "tasks"
    dependencies = "dependency" if satisfied == 1 else "dependencies"
    scope = (
        f"Taskgraph preview: {len(tasks)} new {new_tasks}, "
        f"{satisfied} task {dependencies} satisfied."
    )
    if not tasks:
        print(scope)
        if show_estimates:
            print("Estimated cost — $0.00 (0 new tasks)")
        return choose_when_unavailable(([], [])) if before_push else 0

    print("Loading FXCI pricing data...\n", file=sys.stderr, flush=True)
    try:
        reference = load_estimate_reference()
        if reference["schema_version"] != 1:
            raise ValueError("Unsupported Try estimate reference version")
        pool_data = reference["worker_pools"]
        pool_day = date.fromisoformat(pool_data["date"])
        price_day = date.fromisoformat(reference["spot"]["date"])
        rates = average_rates(reference["spot"]["weekly_csv"])
        pools = pool_data["pools"]
        if not isinstance(pools, dict):
            raise ValueError("Invalid worker pool reference")
        instances = pool_instance_counts(tasks.values(), pools)
        disk_rates = estimated_disk_rates(instances, reference)
    except (
        requests.RequestException,
        KeyError,
        TypeError,
        ValueError,
        InvalidOperation,
    ) as exc:
        print(f"Could not read FXCI pricing data: {exc}")
        return choose_when_unavailable() if before_push else 1

    device_rates = {}
    if any(
        provider == "Hardware" and name in HARDWARE_DEVICES
        for _, provider, name in instances
    ):
        device_rates = hardware_rates(data=reference.get("hardware_costs", {}))
    days_covered = reference["spot"].get("days_covered")
    if days_covered is not None and len(days_covered) < 7:
        print(f"Taskcluster Spot rates cover {len(days_covered)} of the last 7 days.")
    if with_estimate is not None:
        show_breakdown = with_estimate == "y"
        if with_estimate is True and allow_cost_prompt:
            show_breakdown = None
        breakdown_rows = [] if estimate_menu else None
        costs = show_task_costs(
            graph,
            tasks,
            pools,
            rates,
            device_rates,
            show_breakdown,
            scope,
            price_day,
            summary_only=before_push and not show_estimates,
            disk_rates=disk_rates,
            breakdown_rows=breakdown_rows,
            task_history=reference.get("task_durations"),
        )
        if before_push:
            if continue_after_estimate:
                return 0

            def review_optimization(*, accept=accept_optimization):
                suggestion = show_optimization(
                    generator,
                    tasks,
                    costs,
                    summary_only=True,
                    tier1_only=tier1_only,
                )
                return choose_optimization(
                    suggestion,
                    selected_tasks=generator.target_task_set.tasks,
                    accept=accept,
                )

            if estimate_menu:
                return choose_estimate_action(review_optimization, breakdown_rows)
            return review_optimization()
        if optimize:
            show_optimization(generator, tasks, costs, tier1_only=tier1_only)
        return 0

    counts = Counter()
    weighted_disk_rates = Counter()
    for (pool, provider, size), count in instances.items():
        counts[provider, size] += count
        weighted_disk_rates[provider, size] += (
            Fraction(disk_rates.get((pool, size), 0)) * count
        )

    print(
        f"Worker pools: {pool_day} UTC. 7-day average Spot rates through {price_day} UTC."
    )
    print(scope)
    cloud_header = ("VMs (est.)", "VM size", "Avg. USD/hour")
    cloud = {"GCP": [cloud_header], "Azure": [cloud_header]}
    hardware = [("Tasks", "Worker pool", "Device", "USD/device-hour")]
    unknown = [("Tasks (est.)", "Cloud provider", "VM size or worker pool", "Status")]
    for (provider, name), count in sorted(
        counts.items(), key=lambda item: (-item[1], item[0])
    ):
        quantity = f"{float(count):.2f}".rstrip("0").rstrip(".")
        if provider == "Hardware":
            device = HARDWARE_DEVICES.get(name, "—")
            rate = device_rates.get(device)
            hardware.append((
                quantity,
                name,
                device,
                "TBD" if rate is None else f"${rate:.5f}",
            ))
        elif provider == "—":
            unknown.append((quantity, provider, name, "VM type undetermined"))
        else:
            rate = spot_rate(rates, provider, name)
            if rate is None:
                unknown.append((quantity, provider, name, "Hourly rate unknown"))
            else:
                storage = weighted_disk_rates[provider, name] / count
                rate += Decimal(storage.numerator) / storage.denominator
                cloud[provider].append((quantity, name, f"${rate:.5f}"))

    for heading, rows in (
        *cloud.items(),
        ("Hardware", hardware),
        ("Undetermined / unknown", unknown),
    ):
        if len(rows) > 1:
            print(f"\n{heading}")
            print_table(rows)
    return 0


def print_table(rows, align_first=">"):
    widths = [max(map(len, column)) for column in zip(*rows)]
    for row in rows:
        first, *middle, last = row
        columns = [
            f"{first:{align_first}{widths[0]}}",
            *(f"{value:<{width}}" for value, width in zip(middle, widths[1:-1])),
            f"{last:>{widths[-1]}}",
        ]
        print("  ".join(columns))
