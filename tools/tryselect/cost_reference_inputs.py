# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Read public Firefox CI worker history and worker-pool configurations."""

import json
from collections import defaultdict
from datetime import date, timedelta
from itertools import accumulate
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from .cost_reference import decode_json

SOURCE = (
    "https://firefox-ci-tc.services.mozilla.com/api/index/v1/task/"
    "gecko.v2.mozilla-central.latest.source.test-info-worker-data/artifacts/public"
)


PROJECTS = ("autoland", "try")


WINDOW_DAYS = 30


def fetch_json(url):
    request = Request(url, headers={"Accept-Encoding": "gzip"})
    with urlopen(request, timeout=60) as response:
        return decode_json(response.read())


def daily_totals(data, day):
    if data["metadata"]["date"] != day.isoformat():
        raise ValueError(f"Worker data date does not match {day}")
    tables = data["tables"]
    tasks = data["tasks"]
    project_for_group = data["taskGroupInfo"]["projectIds"]
    project_ids = {i for i, name in enumerate(tables["projects"]) if name in PROJECTS}
    completed = {
        i for i, name in enumerate(tables["resolutions"]) if name == "completed"
    }
    day_start = (day - date(1970, 1, 1)).days * 86_400_000
    day_end = day_start + 86_400_000
    seen = set()
    totals = defaultdict(lambda: [0, 0, 0, 0])
    rows = zip(
        accumulate(tasks["scheduled"]),
        tasks["started"],
        tasks["resolved"],
        tasks["resolutionIds"],
        tasks["taskGroupIdIds"],
        tasks["labelIds"],
        tasks["taskQueueIdIds"],
        tasks["taskIds"],
        strict=True,
    )
    for scheduled, start, end, status, group, label, pool, run in rows:
        if (
            status not in completed
            or None in (start, end, group, label, pool)
            or end <= start
            or not day_start <= scheduled + end < day_end
            or project_for_group[group] not in project_ids
            or run in seen
        ):
            continue
        name, queue = tables["labels"][label], tables["taskQueueIds"][pool]
        if not name or not queue:
            continue
        seen.add(run)
        total = totals[name, queue]
        total[0] += end - start
        total[1] += 1
        if start >= 0:
            total[2] += start
            total[3] += 1
    return [[name, pool, *total] for (name, pool), total in sorted(totals.items())]


WORKER_POOLS_URL = (
    "https://firefox-ci-tc.services.mozilla.com/api/worker-manager/v1/worker-pools"
)


def fields(data, *names):
    return {name: data[name] for name in names if name in data}


def gcp_disk(disk):
    init = fields(
        disk.get("initializeParams", {}),
        "diskType",
        "diskSizeGb",
        "provisionedIops",
        "provisionedThroughput",
    )
    kind = init.get("diskType")
    if kind and "/regions/" not in kind:
        init["diskType"] = kind.rsplit("/", 1)[-1]
    return {**fields(disk, "type"), "initializeParams": init}


def azure_disk(disk):
    return {
        **fields(disk, "diskSizeGB"),
        "managedDisk": fields(disk.get("managedDisk", {}), "storageAccountType"),
        "diffDiskSettings": fields(disk.get("diffDiskSettings", {}), "option"),
    }


def launch_config(provider, config):
    if provider.endswith("-gcp"):
        return {
            **fields(config, "region"),
            "machineType": config.get("machineType", "").rsplit("/", 1)[-1],
            "disks": [gcp_disk(disk) for disk in config.get("disks", [])],
            "scheduling": fields(
                config.get("scheduling", {}), "provisioningModel", "preemptible"
            ),
        }
    result = {
        **fields(config, "location"),
        "hardwareProfile": fields(config.get("hardwareProfile", {}), "vmSize"),
    }
    if arm := config.get("armDeployment"):
        params = fields(
            arm.get("parameters", {}),
            "vmSize",
            "diffDiskOption",
            "osDiskStorageAccountType",
            "osDiskSizeGB",
            "dataDisks",
        )
        result["armDeployment"] = {
            "parameters": {
                key: {
                    "value": bool(item.get("value"))
                    if key == "dataDisks"
                    else item.get("value")
                }
                for key, item in params.items()
            },
        }
    else:
        profile = config.get("storageProfile", {})
        if os_disk := profile.get("osDisk"):
            result["storageProfile"] = {
                "osDisk": azure_disk(os_disk),
                "dataDisks": [
                    azure_disk(disk) for disk in profile.get("dataDisks", [])
                ],
            }
    return result


def launch_configs(fetch=fetch_json):
    saved = {}
    params = {"limit": 1000}
    seen = set()
    while True:
        page = fetch(f"{WORKER_POOLS_URL}?{urlencode(params)}")
        for pool in page["workerPools"]:
            name = pool["workerPoolId"]
            provider_id = pool["providerId"]
            if not (provider_id.endswith("-gcp") or provider_id.startswith("azure")):
                continue
            configs = {}
            for launch in pool.get("config", {}).get("launchConfigs", []):
                config = launch_config(provider_id, launch)
                configs[json.dumps(config, sort_keys=True)] = config
            saved[name] = {
                "provider_id": provider_id,
                "configs": list(configs.values()),
            }
        token = page.get("continuationToken")
        if not token:
            return saved
        if token in seen:
            raise ValueError("Taskcluster pool pagination repeated a page")
        seen.add(token)
        params["continuationToken"] = token


def duration_reference(previous, fetch=fetch_json):
    available = {
        date.fromisoformat(value) for value in fetch(f"{SOURCE}/index.json")["dates"]
    }
    end = max(available)
    start = end - timedelta(days=WINDOW_DAYS - 1)
    daily = {
        day: rows
        for day, rows in previous.items()
        if start <= date.fromisoformat(day) <= end
    }
    totals = defaultdict(lambda: [0, 0, 0, 0])
    for day in sorted(available):
        key = day.isoformat()
        if day >= start and key not in daily:
            daily[key] = daily_totals(fetch(f"{SOURCE}/workers-{day}-tasks.json"), day)
    for rows in daily.values():
        for name, pool, runtime, count, queue, samples in rows:
            sums = totals[name, pool]
            sums[0] += runtime
            sums[1] += count
            sums[2] += queue
            sums[3] += samples
    if not totals:
        raise ValueError("No completed Firefox CI runs with usable durations")
    durations = []
    for (name, pool), (runtime, count, queue, samples) in sorted(totals.items()):
        row = {
            "name": name,
            "worker_pool": pool,
            "tasks_considered": count,
            "mean_duration_seconds": round(runtime / (1000 * count), 3),
        }
        if samples:
            row["mean_queue_seconds"] = round(queue / (1000 * samples), 3)
            row["queue_samples"] = samples
        durations.append(row)
    return daily, {
        "schema_version": 1,
        "source": f"{SOURCE}/index.json",
        "projects": list(PROJECTS),
        "window_start": start.isoformat(),
        "window_end": end.isoformat(),
        "days_covered": sorted(daily),
        "tasks": durations,
    }
