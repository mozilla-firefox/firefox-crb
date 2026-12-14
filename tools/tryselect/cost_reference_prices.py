# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Collect and summarize public cloud prices for the Try cost reference."""

import json
import re
import sys
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from email.utils import parsedate_to_datetime
from html import unescape
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

USER_AGENT = "Firefox mach try cost"
GCP_SPOT_URL = "https://cloud.google.com/spot-vms/pricing"
GCP_DISK_URL = "https://cloud.google.com/compute/disks-image-pricing"

SPECS = {
    "c2-standard-16": (16, 64, "c2"),
    "c3-standard-8": (8, 32, "c3"),
    "c3d-standard-8": (8, 32, "c3d"),
    "c3d-standard-8-lssd": (8, 32, "c3d"),
    "c3d-standard-16-lssd": (16, 64, "c3d"),
    "c3d-standard-60-lssd": (60, 240, "c3d"),
    "c4d-standard-8-lssd": (8, 31, "c4d"),
}


def number(value):
    try:
        result = Decimal(str(value))
    except InvalidOperation as exc:
        raise ValueError(f"Expected a finite nonnegative number: {value}") from exc
    if not result.is_finite() or result < 0:
        raise ValueError(f"Expected a finite nonnegative number: {value}")
    return result


def request_json(url):
    """Fetch one page with up to two retries for throttling or service errors."""
    expected_host = "prices.azure.com"
    if urlsplit(url).scheme != "https" or urlsplit(url).netloc not in (
        expected_host,
        expected_host + ":443",
    ):
        raise ValueError("Unexpected Azure pricing URL")
    request = Request(url, headers={"User-Agent": USER_AGENT})
    waited = 0
    for attempt in range(3):
        try:
            with urlopen(request, timeout=60) as response:
                return json.load(response)
        except HTTPError as exc:
            if exc.code not in (429, 503) or attempt == 2:
                raise
            delays = []
            for name, value in (exc.headers or {}).items():
                if (
                    name.lower() == "retry-after"
                    or name.lower().startswith("x-ms-ratelimit-")
                    and name.lower().endswith("retry-after")
                ):
                    if re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", value.strip()):
                        delays.append(float(value))
                    elif name.lower() == "retry-after":
                        try:
                            delays.append(
                                max(
                                    0,
                                    (
                                        parsedate_to_datetime(value)
                                        - datetime.now(timezone.utc)
                                    ).total_seconds(),
                                )
                            )
                        except (ValueError, TypeError):
                            pass
            delay = max(delays + [5 * 2**attempt]) + 1
            if waited + delay > 240:
                raise  # Do not retry earlier than the server allows or wait without a bound.
            print(
                f"Azure pricing HTTP {exc.code}; retrying in {delay:g} seconds",
                file=sys.stderr,
            )
            exc.close()
            time.sleep(delay)
            waited += delay


AZURE_URL = "https://prices.azure.com/api/retail/prices"


AZURE_FILTER = (
    "serviceName eq 'Virtual Machines' and priceType eq 'DevTestConsumption' "
    "and contains(meterName,'Spot') and contains(productName,'Windows')"
)


def azure_next_page(page):
    link = page.get("NextPageLink")
    if link is not None and not isinstance(link, str):
        raise ValueError("Azure NextPageLink must be a string or null")
    return link


def azure_effective_date(value):
    if not isinstance(value, str):
        return None
    if value.endswith("Z"):
        value = value[:-1] + "+00:00"
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        return None


def azure_spot_rates(now):
    url = (
        AZURE_URL
        + "?"
        + urlencode({"api-version": "2023-01-01-preview", "$filter": AZURE_FILTER})
    )
    current = {}
    visited = set()
    while url:
        if url in visited:
            raise ValueError("Azure price pagination repeated a page")
        visited.add(url)
        page = request_json(url)
        for item in page["Items"]:
            if not isinstance(item, dict):
                continue
            size = item.get("armSkuName")
            region = item.get("armRegionName")
            product = item.get("productName")
            meter = item.get("meterName")
            if not (
                isinstance(size, str)
                and re.fullmatch(r"Standard_[A-Za-z0-9_-]+", size)
                and isinstance(region, str)
                and re.fullmatch(r"[a-z0-9]+", region)
                and item.get("currencyCode") == "USD"
                and item.get("unitOfMeasure") == "1 Hour"
                and item.get("type") == "DevTestConsumption"
                and isinstance(product, str)
                and "Windows" in product
                and isinstance(meter, str)
                and meter.endswith(" Spot")
                and item.get("isPrimaryMeterRegion") is True
            ):
                continue
            effective = azure_effective_date(item.get("effectiveStartDate"))
            if effective is None or not effective.tzinfo or effective > now:
                continue
            minimum = item.get("tierMinimumUnits")
            if type(minimum) not in (int, float) or minimum != 0:
                continue
            try:
                rate = number(item.get("retailPrice"))
            except ValueError:
                continue
            key = (size, region)
            if key not in current or effective > current[key][0]:
                current[key] = (effective, {rate})
            elif effective == current[key][0]:
                current[key][1].add(rate)
        url = azure_next_page(page)

    rates = [
        {"machine_type": size, "region": region, "usd_per_hour": str(next(iter(rates)))}
        for (size, region), (_, rates) in sorted(current.items())
        if len(rates) == 1
    ]
    if not rates:
        raise ValueError("No unambiguous Azure Windows Dev/Test Spot rates")
    return {
        "source": AZURE_URL,
        "retrieved_at": now.isoformat(),
        "rates": rates,
    }


def text_leaves(node):
    if isinstance(node, str):
        yield unescape(re.sub(r"<[^>]*>", "", node)).strip()
    elif isinstance(node, list):
        for child in node:
            yield from text_leaves(child)


def pricing_payload(html):
    # shortcut: Google's regional table payload is undocumented; fail closed if it changes.
    marker = re.search(r"AF_initDataCallback\(\{key: 'ds:0'.*?\bdata:", html, re.S)
    if not marker:
        raise ValueError("Google public regional pricing payload is missing")
    data, _ = json.JSONDecoder().raw_decode(html[marker.end() :].lstrip())
    return data


def parse_rates(html, *, all_machine_types=False):
    data = pricing_payload(html)
    expected = {size.removesuffix("-lssd"): spec[:2] for size, spec in SPECS.items()}
    rates = {}
    conflicts = set()

    def visit(node):
        if not isinstance(node, list):
            return
        if len(node) >= 3 and isinstance(node[1], list) and isinstance(node[2], str):
            region = re.search(r"\(([a-z]+-[a-z]+[0-9]+)\)$", node[2])
            headers = list(text_leaves(node[0]))
            if region and headers == [
                "Machine type",
                "Virtual CPUs",
                "Memory",
                "Current Spot pricing (USD)",
            ]:
                for row in node[1]:
                    cells = list(text_leaves(row))
                    if len(cells) != 4:
                        continue
                    if all_machine_types:
                        if not re.fullmatch(r"[a-z][a-z0-9-]+", cells[0]):
                            continue
                    elif cells[0] not in expected:
                        continue
                    size, cpu, memory, price = cells
                    memory_match = re.fullmatch(r"([0-9]+(?:\.[0-9]+)?) GiB", memory)
                    price_match = re.fullmatch(
                        r"\$([0-9]+(?:\.[0-9]+)?) / 1 hour", price
                    )
                    if not memory_match or not price_match:
                        continue  # Ignore monthly views and unavailable prices, never guess units.
                    if (
                        size in expected
                        and (number(cpu), number(memory_match[1])) != expected[size]
                    ):
                        raise ValueError(
                            f"Public Spot machine specifications changed: {size}"
                        )
                    key = (size, region[1])
                    value = number(price_match[1])
                    if key in rates and rates[key] != value:
                        if not all_machine_types:
                            raise ValueError(
                                f"Conflicting public Spot prices: {size}/{region[1]}"
                            )
                        conflicts.add(key)
                    rates[key] = value
        for child in node:
            visit(child)

    visit(data)
    for key in conflicts:
        del rates[key]
    if not rates:
        raise ValueError("No supported regional USD hourly CPU/RAM Spot prices found")
    return rates


def gcp_rates(html, *, spot):
    rates = {}

    def visit(node, in_local_ssd=False):
        if not isinstance(node, list):
            return
        in_local_ssd = in_local_ssd or "local-ssd-pricing" in node
        if len(node) >= 3 and isinstance(node[1], list) and isinstance(node[2], str):
            region = re.search(r"\(([a-z]+-[a-z]+[0-9]+)\)$", node[2])
            if region and (not spot or in_local_ssd):
                headers = list(text_leaves(node[0]))
                if spot and headers == ["VM", "Current Spot pricing (USD)"]:
                    collect(node[1], region[1], "Spot")
                elif not spot and headers[:2] in (
                    ["Type", "Price (USD)"],
                    ["Type", "Default* (USD)"],
                ):
                    collect(node[1], region[1], "OnDemand")
        for child in node:
            visit(child, in_local_ssd)

    def collect(rows, region, usage_type):
        for row in rows:
            cells = list(text_leaves(row))
            if len(cells) < 2:
                continue
            name, *values = cells
            family = ""
            if usage_type == "Spot":
                if not re.fullmatch(r"All|[A-Z][A-Z0-9]+", name):
                    continue
                product, meter, family = (
                    "Local SSD",
                    "Local SSD provisioned space",
                    name,
                )
            elif name == "Local SSD provisioned space":
                product, meter = "Local SSD", name
            elif name.startswith("Hyperdisk ") and " provisioned " in name:
                product, meter = "Hyperdisk", name
            elif re.fullmatch(
                r"(?:Regional )?(?:standard|ssd|balanced|extreme) provisioned (?:space|IOPS)",
                name,
                re.I,
            ):
                product, meter = "Persistent Disk", name
            else:
                continue
            tiers = [("", values[0])]
            tiered = len(values) > 1 and not values[0].startswith("$")
            if tiered:
                if len(values) % 2:
                    raise ValueError(
                        f"Incomplete Google disk tiers for {meter}/{region}"
                    )
                tiers = list(zip(values[::2], values[1::2]))
            accepted = 0
            for threshold, raw_price in tiers:
                price = re.fullmatch(
                    r"\$([0-9]+(?:\.[0-9]+)?)(?: \(Free\))? / 1 (gibibyte hour|hour)(?:, per (1 month / account))?",
                    raw_price,
                )
                if not price or (usage_type == "Spot" and price[2] != "gibibyte hour"):
                    continue  # Ignore the monthly display of the same rates.
                accepted += 1
                tier = re.match(r"^([0-9]+) (gibibyte month) ", threshold)
                if threshold and not tier:
                    raise ValueError(f"Unexpected Google disk tier: {threshold}")
                minimum = int(tier[1]) if tier else 0
                key = (region, meter, family, minimum)
                rate = {
                    "region": region,
                    "sku_id": "",
                    "product": product,
                    "meter": meter,
                    "machine_family": family,
                    "usage_type": usage_type,
                    "unit": price[2],
                    "tier_minimum": minimum,
                    "tier_unit": tier[2] if tier else "",
                    "tier_period": price[3] or "",
                    "usd": price[1],
                    "effective_at": "",
                }
                if key in rates and rates[key] != rate:
                    raise ValueError(f"Conflicting Google disk rates for {key}")
                rates[key] = rate
            if tiered and 0 < accepted < len(tiers):
                raise ValueError(f"Incomplete Google disk tiers for {meter}/{region}")

    visit(pricing_payload(html))
    required_products = (
        {"Local SSD"} if spot else {"Local SSD", "Persistent Disk", "Hyperdisk"}
    )
    if not required_products <= {rate["product"] for rate in rates.values()}:
        raise ValueError("Incomplete public Google disk tables")
    return list(rates.values())


AZURE_DISK_FILTER = (
    "serviceName eq 'Storage' and priceType eq 'Consumption' and "
    "(contains(productName,'Managed Disks') or contains(productName,'Ultra Disks'))"
)


def azure_disk_rates(now):
    url = (
        AZURE_URL
        + "?"
        + urlencode({"api-version": "2023-01-01-preview", "$filter": AZURE_DISK_FILTER})
    )
    current = {}
    conflicts = set()
    visited = set()
    while url:
        if url in visited:
            raise ValueError("Azure price pagination repeated a page")
        visited.add(url)
        page = request_json(url)
        for item in page["Items"]:
            if (
                not isinstance(item, dict)
                or item.get("type") != "Consumption"
                or item.get("currencyCode") != "USD"
                or item.get("isPrimaryMeterRegion") is not True
            ):
                continue
            region, sku, product, meter, meter_id, unit = (
                item.get(field)
                for field in (
                    "armRegionName",
                    "skuId",
                    "productName",
                    "meterName",
                    "meterId",
                    "unitOfMeasure",
                )
            )
            if not all(
                isinstance(value, str) and value
                for value in (region, sku, product, meter, meter_id, unit)
            ):
                continue
            effective = azure_effective_date(item.get("effectiveStartDate"))
            if effective is None or not effective.tzinfo or effective > now:
                continue
            minimum = item.get("tierMinimumUnits")
            if type(minimum) not in (int, float):
                continue
            try:
                number(minimum)
                usd = number(item.get("retailPrice"))
            except ValueError:
                continue
            rate = {
                "region": region,
                "sku_id": sku,
                "product": product,
                "meter": meter,
                "machine_family": "",
                "usage_type": "Consumption",
                "unit": unit,
                "tier_minimum": minimum,
                "tier_unit": "",
                "tier_period": "",
                "usd": usd,
                "effective_at": item["effectiveStartDate"],
            }
            key = (meter_id, region, sku, minimum)
            previous = current.get(key)
            if previous is None or effective > previous[0]:
                current[key] = (effective, rate)
                conflicts.discard(key)
            elif effective == previous[0] and any(
                previous[1][field] != value
                for field, value in rate.items()
                if field != "effective_at"
            ):
                conflicts.add(key)
        url = azure_next_page(page)
    if conflicts:
        meter_id = min(conflicts)[0]
        raise ValueError(f"Conflicting Azure disk rates for meter {meter_id}")
    return [{**rate, "usd": str(rate["usd"])} for _, rate in current.values()]


HEADERS = (
    "Provider",
    "Instance type",
    "Average USD/hour",
    "Days sampled",
    "Regions sampled",
)


def price_averages(snapshots, end, days):
    start = end - timedelta(days=days - 1)
    daily_rates = {}
    for snapshot in snapshots:
        day = date.fromisoformat(snapshot["date"])
        if not start <= day <= end:
            continue
        for provider, catalog in snapshot["providers"].items():
            for row in catalog["rates"]:
                daily_rates.setdefault(
                    (provider, row["machine_type"], day, row["region"]),
                    number(row["usd_per_hour"]),
                )
    by_day = defaultdict(dict)
    for (provider, size, day, region), rate in daily_rates.items():
        by_day[provider, size, day][region] = rate

    def mean(rates):
        return sum(rates, Decimal(0)) / len(rates)

    by_size = defaultdict(list)
    for (provider, size, _), rates in by_day.items():
        by_size[provider, size].append(rates)

    return [
        (
            provider,
            size,
            f"{mean([mean(day.values()) for day in samples]):.8f}",
            f"{len(samples)}/{days}",
            len(set().union(*samples)),
        )
        for (provider, size), samples in sorted(by_size.items())
    ]


INPUT_ERRORS = (OSError, EOFError, ValueError, KeyError, TypeError, HTTPException)


def fetch_html(url):
    request = Request(url, headers={"User-Agent": USER_AGENT})
    with urlopen(request, timeout=60) as response:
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
                    gcp_rates(fetch_html(GCP_DISK_URL), spot=False),
                )
            ),
            ("disk", "gcp-local-ssd-spot"): pool.submit(
                lambda: gcp_rates(spot_html.result(), spot=True)
            ),
        }
        spot, disk, failures = {}, {}, {}
        for (kind, provider), job in sources.items():
            try:
                (spot if kind == "spot" else disk)[provider] = job.result()
            except INPUT_ERRORS as exc:
                failures[f"{kind}/{provider}"] = str(exc)
                print(f"{kind}/{provider} unavailable: {exc}", file=sys.stderr)
    local_ssd_rates = disk.pop("gcp-local-ssd-spot", None)
    if local_ssd_rates:
        if "gcp" in disk:
            disk["gcp"]["rates"].extend(local_ssd_rates)
        else:
            disk["gcp"] = disk_snapshot("gcp", now, local_ssd_rates)
            disk["gcp"]["source"] = GCP_SPOT_URL
        disk["gcp"]["spot_source"] = GCP_SPOT_URL
    return (
        {"date": now.date().isoformat(), "providers": spot, "failures": failures},
        disk,
    )
