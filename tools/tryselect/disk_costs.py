# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.


import re
from collections import defaultdict
from decimal import Decimal, InvalidOperation

import requests

from . import cost_reference
from .costs import REFERENCE_URL

WORKER_POOLS = (
    "https://firefox-ci-tc.services.mozilla.com/api/worker-manager/v1/worker-pools"
)
ERRORS = (requests.RequestException, KeyError, TypeError, ValueError, InvalidOperation)
GCP_METERS = {
    "pd-standard": "Standard provisioned space",
    "pd-balanced": "Balanced provisioned space",
    "pd-ssd": "SSD provisioned space",
    "hyperdisk-balanced": "Hyperdisk Balanced provisioned space",
    "hyperdisk-throughput": "Hyperdisk Throughput provisioned space",
}
AZURE_TIERS = {
    "Standard_LRS": ("S", ((32, 4), (64, 6))),
    "StandardSSD_LRS": ("E", ((4, 1), (8, 2), (16, 3), (32, 4), (64, 6))),
    "Premium_LRS": ("P", ((4, 1), (8, 2), (16, 3), (32, 4), (64, 6))),
}
LARGE_TIERS = (
    (128, 10),
    (256, 15),
    (512, 20),
    (1024, 30),
    (2048, 40),
    (4096, 50),
    (8192, 60),
    (16384, 70),
    (32767, 80),
)


def historical_launches(day, pool_ids):
    try:
        response = requests.get(
            cost_reference.mach_artifact_url(cost_reference.LAUNCHES, day), timeout=15
        )
        response.raise_for_status()
        snapshot = cost_reference.decode_json(response.content)
        if snapshot["date"] != day.isoformat():
            return {}
        return {
            pool: parse_launches(
                "GCP" if row["provider_id"].endswith("-gcp") else "Azure",
                row["configs"],
            )
            for pool, row in snapshot["pools"].items()
            if pool in pool_ids
        }
    except ERRORS:
        return {}


def load_launches(pool_ids):
    launches = {}
    params = {"limit": 1000}
    seen = set()
    try:
        while True:
            response = requests.get(WORKER_POOLS, params=params, timeout=10)
            response.raise_for_status()
            page = response.json()
            for pool in page["workerPools"]:
                if pool["workerPoolId"] in pool_ids:
                    provider_id = pool["providerId"]
                    provider = (
                        "GCP"
                        if provider_id.endswith("-gcp")
                        else "Azure"
                        if provider_id.startswith("azure")
                        else None
                    )
                    if provider:
                        launches[pool["workerPoolId"]] = parse_launches(
                            provider, pool["config"].get("launchConfigs", [])
                        )
            token = page.get("continuationToken")
            if not token or token in seen or pool_ids <= launches.keys():
                return launches
            seen.add(token)
            params["continuationToken"] = token
    except ERRORS:
        return launches


def gcp_disks(config, size):
    family = size.split("-", 1)[0]
    if family in {"c3", "c3d", "m3"}:
        default = "pd-balanced"
    elif family in {
        "c2",
        "c2d",
        "g1",
        "n1",
        "n2",
        "n2d",
        "t2a",
        "t2d",
        "e2",
        "m1",
        "m2",
    }:
        default = "pd-standard"
    elif family in {"a3", "h3", "z3", "c4", "c4a", "c4d", "c4n", "n4", "n4d", "m4"}:
        default = "hyperdisk-balanced"
    else:
        default = ""
    disks = config.get("disks")
    if not disks:
        return None
    spot = config.get("scheduling", {})
    is_spot = spot.get("provisioningModel") == "SPOT" or spot.get("preemptible") is True
    result = []
    for disk in disks:
        init = disk.get("initializeParams", {})
        kind = init.get("diskType", "").rsplit("/", 1)[-1]
        if kind == "local-ssd" and disk.get("type") == "SCRATCH":
            # shortcut: known FXCI families use 375-GiB devices. Verify new families before pricing.
            if family not in {"c2", "c3", "c3d", "c4d", "n2", "n2d"}:
                return None
            result.append((
                "Local SSD provisioned space",
                "Spot" if is_spot else "OnDemand",
                375,
            ))
            continue
        meter = GCP_METERS.get(kind or default)
        gib = init.get("diskSizeGb")
        if (
            disk.get("type") != "PERSISTENT"
            or not meter
            or not positive_gib(gib)
            or init.get("provisionedIops")
            or init.get("provisionedThroughput")
            or "/regions/" in init.get("diskType", "")
        ):
            return None
        result.append((meter, "OnDemand", int(gib)))
    if size.endswith("-lssd") and all(
        meter != "Local SSD provisioned space" for meter, _, _ in result
    ):
        return None
    return tuple(sorted(result))


def positive_gib(value):
    return (
        type(value) is int
        and value > 0
        or isinstance(value, str)
        and value.isascii()
        and value.isdecimal()
        and int(value) > 0
    )


def azure_disk(disk, *, os_disk=False):
    account = disk.get("managedDisk", {}).get("storageAccountType")
    is_local = os_disk and disk.get("diffDiskSettings", {}).get("option") == "Local"
    if is_local and account == "Standard_LRS":
        return ()
    tier = AZURE_TIERS.get(account)
    gib = disk.get("diskSizeGB")
    if not tier or not positive_gib(gib):
        return None
    prefix, small_tiers = tier
    for limit, number in (*small_tiers, *LARGE_TIERS):
        if int(gib) <= limit:
            return ((f"{prefix}{number} LRS Disk", "Consumption", 1),)
    return None


def azure_disks(config):
    if arm := config.get("armDeployment"):
        params = {
            name: item.get("value") for name, item in arm.get("parameters", {}).items()
        }
        if "diffDiskOption" not in params or params.get("dataDisks"):
            return None
        return azure_disk(
            {
                "managedDisk": {
                    "storageAccountType": params.get("osDiskStorageAccountType")
                },
                "diskSizeGB": params.get("osDiskSizeGB"),
                "diffDiskSettings": {"option": params["diffDiskOption"]},
            },
            os_disk=True,
        )
    profile = config.get("storageProfile", {})
    if not profile.get("osDisk"):
        return None
    disks = [azure_disk(profile["osDisk"], os_disk=True)]
    disks.extend(azure_disk(disk) for disk in profile.get("dataDisks", []))
    return (
        None
        if None in disks
        else tuple(sorted(disk for group in disks for disk in group))
    )


def parse_launches(provider, configs):
    layouts = defaultdict(set)
    for config in configs:
        try:
            if provider == "GCP":
                region = config["region"]
                size = config["machineType"].rsplit("/", 1)[-1]
                disks = gcp_disks(config, size)
            else:
                region = config["location"]
                params = config.get("armDeployment", {}).get("parameters", {})
                size = params.get("vmSize", {}).get("value") or config.get(
                    "hardwareProfile", {}
                ).get("vmSize")
                disks = azure_disks(config)
            if region and size:
                layouts[size, region.lower()].add(disks)
        except (AttributeError, KeyError, TypeError, ValueError):
            continue
    return layouts


def parse_rates(snapshot, provider, day):
    if (
        snapshot["provider"] != provider.lower()
        or snapshot["date"] != day.isoformat()
        or snapshot["currency"] != "USD"
    ):
        raise ValueError("Unexpected disk price snapshot")
    offers = defaultdict(lambda: defaultdict(set))
    for row in snapshot["rates"]:
        if provider == "GCP" and row["unit"] != "gibibyte hour":
            continue
        if provider == "Azure" and row["unit"] != "1/Month":
            continue
        rate = Decimal(row["usd"])
        if not rate.is_finite() or rate < 0:
            raise ValueError("Invalid disk price")
        key = (
            row["region"],
            row["meter"],
            row["usage_type"],
            row.get("machine_family", ""),
        )
        offers[key][row["tier_minimum"]].add(rate)
    rates = {}
    for key, tiers in offers.items():
        # Use the paid marginal GCP rate. Free tier eligibility is account-wide.
        tier = tiers[max(tiers)]
        if len(tier) == 1:
            (rate,) = tier
            rates[key] = rate if provider == "GCP" else rate / 730
    return rates


def rate_history(provider, days):
    base = f"{REFERENCE_URL}/disk-prices/{provider.lower()}"
    use_taskcluster = cost_reference.uses_taskcluster()
    index = {}
    if not use_taskcluster:
        try:
            response = requests.get(f"{base}/history.json", timeout=10)
            response.raise_for_status()
            index = response.json()["snapshots"]
        except ERRORS:
            return {}
    rates = {}
    for day in days:
        try:
            if use_taskcluster:
                url = cost_reference.mach_artifact_url(
                    f"disk-{provider.lower()}.json", day
                )
            else:
                url = index[day.isoformat()]
                path = re.escape(f"{base}/{day}/") + r"[0-9]+-[0-9]+/snapshot\.json"
                if not re.fullmatch(path, url):
                    continue
            response = requests.get(url, timeout=10)
            response.raise_for_status()
            rates[day] = parse_rates(response.json(), provider, day)
        except ERRORS:
            continue
    return rates


def layout_rate(layouts, rates, size, region):
    profiles = layouts.get((size, region), set())
    if len(profiles) != 1 or None in profiles:
        return None
    (disks,) = profiles
    total = Decimal(0)
    for meter, usage, amount in disks:
        family = size.split("-", 1)[0].upper() if usage == "Spot" else ""
        rate = rates.get((region, meter, usage, family))
        if rate is None and usage == "Spot":
            rate = rates.get((region, meter, usage, "All"))
        if rate is None:
            return None
        total += amount * rate
    return total


def average_rate(layouts, rates, size):
    regional = [
        layout_rate(layouts, rates, size, region)
        for machine, region in layouts
        if machine == size
    ]
    if regional and None not in regional:
        return sum(regional) / len(regional)
    return None
