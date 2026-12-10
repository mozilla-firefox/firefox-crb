# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Publish the public Firefox CI cost reference as Taskcluster artifacts."""

import csv
import gzip
import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from io import StringIO
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

from .cost_reference import BUNDLE, HARDWARE, LAUNCHES, SPOT, artifact_url
from .cost_reference_inputs import duration_reference, fetch_json, launch_configs
from .cost_reference_prices import (
    AZURE_URL,
    GCP_DISK_URL,
    GCP_SPOT_URL,
    HEADERS,
    azure_disk_rates,
    azure_spot_rates,
    gcp_rates,
    parse_rates,
    price_averages,
)

WINDOW = 7
RUNTIME_CACHE = "runtime-days.json.gz"
INPUT_ERRORS = (OSError, EOFError, ValueError, KeyError, TypeError)


def fetch_html(url):
    with urlopen(url, timeout=60) as response:
        return response.read().decode("utf-8")


def gcp_spot_rates(html, now):
    return {
        "source": GCP_SPOT_URL,
        "retrieved_at": now.isoformat(),
        "rates": [
            {"machine_type": size, "region": region, "usd_per_hour": str(rate)}
            for (size, region), rate in sorted(
                parse_rates(html, all_machine_types=True).items()
            )
        ],
    }


def disk_snapshot(provider, now, rates):
    snapshot = {
        "provider": provider,
        "date": now.date().isoformat(),
        "currency": "USD",
        "source": AZURE_URL if provider == "azure" else GCP_DISK_URL,
        "retrieved_at": now.isoformat(),
        "rates": list(rates),
    }
    if provider == "gcp":
        snapshot["spot_source"] = GCP_SPOT_URL
    if not snapshot["rates"]:
        raise ValueError(f"No {provider} disk rates")
    return snapshot


def public_prices(now):
    # The public GCP Spot page contains both compute and local SSD prices.
    with ThreadPoolExecutor(max_workers=4) as pool:
        spot_html = pool.submit(fetch_html, GCP_SPOT_URL)
        sources = {
            ("spot", "Azure"): pool.submit(azure_spot_rates, now),
            ("disk", "azure"): pool.submit(
                lambda: disk_snapshot("azure", now, azure_disk_rates(now))
            ),
            ("spot", "GCP"): pool.submit(
                lambda: gcp_spot_rates(spot_html.result(), now)
            ),
            ("disk", "gcp"): pool.submit(
                lambda: disk_snapshot(
                    "gcp",
                    now,
                    gcp_rates(fetch_html(GCP_DISK_URL), spot=False)
                    + gcp_rates(spot_html.result(), spot=True),
                )
            ),
        }
        spot, disk, failures = {}, {}, {}
        for (kind, provider), job in sources.items():
            try:
                (spot if kind == "spot" else disk)[provider] = job.result()
            except INPUT_ERRORS as exc:
                failures[f"{kind}/{provider}"] = str(exc)
                print(f"{kind}/{provider} unavailable: {exc}", file=sys.stderr)
    return (
        {"date": now.date().isoformat(), "providers": spot, "failures": failures},
        disk,
    )


def historical(filename, day):
    try:
        return fetch_json(artifact_url(filename, day))
    except HTTPError as exc:
        if exc.code != 404:
            print(f"{filename} for {day} unavailable: {exc}", file=sys.stderr)
    except INPUT_ERRORS as exc:
        print(f"{filename} for {day} unavailable: {exc}", file=sys.stderr)
    return {}


def instance_types(launch):
    sizes = set()
    for config in launch["configs"]:
        params = config.get("armDeployment", {}).get("parameters", {})
        size = (
            config.get("machineType")
            or params.get("vmSize", {}).get("value")
            or config.get("hardwareProfile", {}).get("vmSize")
        )
        if size:
            sizes.add(size)
    return sorted(sizes)


def write_json(output, filename, data):
    payload = json.dumps(data, separators=(",", ":"), sort_keys=True).encode()
    if filename.endswith(".gz"):
        payload = gzip.compress(payload, mtime=0)
    (output / filename).write_bytes(payload)


def publish(output, now):
    output.mkdir(parents=True, exist_ok=True)
    today = now.date()
    today_key = today.isoformat()
    prior_days = [today - timedelta(days=offset) for offset in range(1, WINDOW)]
    spot, disk = public_prices(now)
    if not spot["providers"]:
        raise ValueError("No current public Spot prices")
    write_json(output, SPOT, spot)
    for provider, snapshot in disk.items():
        write_json(output, f"disk-{provider}.json", snapshot)
    hardware = json.loads(
        Path(__file__).with_name("cost_reference_hardware.json").read_text()
    )
    write_json(output, HARDWARE, hardware)

    snapshots = [spot]
    for day in prior_days:
        snapshot = historical(SPOT, day)
        if snapshot.get("date") == day.isoformat() and snapshot.get("providers"):
            snapshots.append(snapshot)
        for provider in {"azure", "gcp"} - disk.keys():
            snapshot = historical(f"disk-{provider}.json", day)
            if (
                snapshot.get("date") == day.isoformat()
                and snapshot.get("provider") == provider
                and snapshot.get("currency") == "USD"
                and snapshot.get("rates")
            ):
                disk[provider] = snapshot

    weekly = StringIO()
    writer = csv.writer(weekly)
    writer.writerow(HEADERS)
    writer.writerows(price_averages(snapshots, today, WINDOW))

    try:
        launches = launch_configs()
        if not launches:
            raise ValueError("No supported Firefox CI worker pools")
        write_json(output, LAUNCHES, {"date": today_key, "pools": launches})
        cached = {}
        for day in prior_days:
            cached = historical(RUNTIME_CACHE, day)
            if cached:
                break
        runtime_days, durations = duration_reference(cached)
    except INPUT_ERRORS as exc:
        print(f"Daily prices published. No estimate bundle: {exc}", file=sys.stderr)
        return

    write_json(output, RUNTIME_CACHE, runtime_days)
    write_json(output, "task-durations.json", durations)
    write_json(
        output,
        BUNDLE,
        {
            "schema_version": 1,
            "spot": {
                "date": today_key,
                "weekly_csv": weekly.getvalue(),
                "days_covered": sorted(snapshot["date"] for snapshot in snapshots),
            },
            "worker_pools": {
                "date": today_key,
                "pools": {
                    pool: {
                        "provider_id": launch["provider_id"],
                        "instance_types": instance_types(launch),
                    }
                    for pool, launch in launches.items()
                },
            },
            "launch_configs": launches,
            "disk_prices": disk,
            "task_durations": durations,
            "hardware_costs": hardware,
        },
    )


if __name__ == "__main__":
    now = datetime.now(timezone.utc)
    if os.environ.get("MOZ_SCM_LEVEL") == "3" and not os.environ[
        "MOZ_BUILD_DATE"
    ].startswith(now.strftime("%Y%m%d")):
        sys.exit("The Firefox CI price index date does not match the current UTC date")
    publish(Path(sys.argv[1]), now)
