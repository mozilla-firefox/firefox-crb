# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import json
from datetime import datetime, timezone
from http.client import IncompleteRead
from io import BytesIO
from itertools import permutations
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

import mozunit
import pytest
from tryselect import cost_reference_prices as prices


@pytest.fixture
def azure_disk_item():
    return {
        "effectiveStartDate": "2026-11-01T00:00:00Z",
        "currencyCode": "USD",
        "isPrimaryMeterRegion": True,
        "armRegionName": "eastus",
        "tierMinimumUnits": 0,
        "retailPrice": 0.1,
        "type": "Consumption",
        "skuId": "disk",
        "productName": "Standard Managed Disks",
        "meterName": "S10 Disk",
        "meterId": "meter",
        "unitOfMeasure": "1/Month",
    }


@pytest.fixture
def azure_spot_item(azure_disk_item):
    shared = {
        key: value
        for key, value in azure_disk_item.items()
        if key not in ("skuId", "meterId")
    }
    return {
        **shared,
        "armSkuName": "Standard_D2",
        "unitOfMeasure": "1 Hour",
        "type": "DevTestConsumption",
        "productName": "Virtual Machines Windows",
        "meterName": "D2 Spot",
    }


@pytest.mark.parametrize(
    "invalid_field",
    [
        pytest.param(None, id="valid"),
        "meterName",
        "effectiveStartDate",
        "productName",
        "armSkuName",
        "armRegionName",
        "tierMinimumUnits",
        "retailPrice",
        "type",
        "currencyCode",
        "skuId",
        "meterId",
        "unitOfMeasure",
    ],
)
def test_azure_retail_prices_skip_invalid_rows(
    monkeypatch, invalid_field, azure_disk_item, azure_spot_item
):
    class Python310Datetime(datetime):
        @classmethod
        def fromisoformat(cls, value):
            if value.endswith("Z"):
                raise ValueError(f"Invalid isoformat string: {value!r}")
            return super().fromisoformat(value)

    monkeypatch.setattr(prices, "datetime", Python310Datetime)
    now = datetime(2026, 12, 10, tzinfo=timezone.utc)
    disk = azure_disk_item
    spot = azure_spot_item
    naive_disk = {**disk, "effectiveStartDate": "2026-11-15T00:00:00", "retailPrice": 9}
    items = [naive_disk, spot, disk, disk]
    if invalid_field:
        malformed = []
        for source in (spot, disk):
            if invalid_field in source:
                row = {**source, "retailPrice": 9, invalid_field: None}
                malformed.append(row)
                malformed.append({
                    key: value for key, value in row.items() if key != invalid_field
                })
                if invalid_field == "tierMinimumUnits":
                    malformed.append({**row, invalid_field: "0"})
        items = [None, *malformed, *items]
    monkeypatch.setattr(prices, "request_json", lambda _: {"Items": items})
    spot_snapshot = prices.azure_spot_rates(now)
    assert spot_snapshot["retrieved_at"] == now.isoformat()
    assert spot_snapshot["rates"] == [
        {"machine_type": "Standard_D2", "region": "eastus", "usd_per_hour": "0.1"}
    ]
    (disk_rate,) = prices.azure_disk_rates(now)
    assert disk_rate["meter"] == "S10 Disk"
    assert disk_rate["usd"] == "0.1"


@pytest.mark.parametrize("order", list(permutations(range(3))))
def test_azure_disk_ignores_stale_conflicts_across_pages(
    monkeypatch, azure_disk_item, order
):
    rows = [
        azure_disk_item,
        {**azure_disk_item, "retailPrice": 0.2},
        {
            **azure_disk_item,
            "effectiveStartDate": "2026-12-01T00:00:00Z",
            "retailPrice": 0.3,
        },
    ]
    first, second, third = (rows[index] for index in order)
    next_page = f"{prices.AZURE_URL}?next=1"

    def fetch(url):
        if url == next_page:
            return {"Items": [third]}
        return {"Items": [first, second], "NextPageLink": next_page}

    monkeypatch.setattr(prices, "request_json", fetch)
    (rate,) = prices.azure_disk_rates(datetime(2026, 12, 10, tzinfo=timezone.utc))
    assert rate["usd"] == "0.3"


@pytest.mark.parametrize("price,conflict", [(0.1, False), ("0.10", False), (0.2, True)])
def test_azure_disk_checks_latest_conflicts_by_instant(
    monkeypatch, azure_disk_item, price, conflict
):
    equivalent_date = {
        **azure_disk_item,
        "effectiveStartDate": "2026-11-01T01:00:00+01:00",
        "retailPrice": price,
    }
    monkeypatch.setattr(
        prices, "request_json", lambda _: {"Items": [azure_disk_item, equivalent_date]}
    )
    now = datetime(2026, 12, 10, tzinfo=timezone.utc)
    if conflict:
        with pytest.raises(
            ValueError, match="Conflicting Azure disk rates for meter meter"
        ):
            prices.azure_disk_rates(now)
    else:
        (rate,) = prices.azure_disk_rates(now)
        assert rate["usd"] == "0.1"


@pytest.mark.parametrize(
    "fetcher,url,result",
    [
        (prices.request_json, prices.AZURE_URL, {"Items": []}),
        (prices.fetch_html, prices.GCP_SPOT_URL, '{"Items": []}'),
    ],
    ids=["azure", "gcp"],
)
def test_pricing_requests_identify_tryselect(monkeypatch, fetcher, url, result):
    def fetch(request, *, timeout):
        assert request.get_method() == "GET"
        assert request.get_header("User-agent") == "Firefox mach try cost"
        assert not request.has_header("Content-type")
        return BytesIO(b'{"Items": []}')

    monkeypatch.setattr(prices, "urlopen", fetch)
    assert fetcher(url) == result


@pytest.mark.parametrize("status", [429, 503])
def test_azure_get_stops_after_two_retries(monkeypatch, status):
    requests = []
    delays = []

    def fetch(request, *, timeout):
        requests.append(request.full_url)
        raise HTTPError(
            request.full_url, status, "Retry", {"Retry-After": "20"}, BytesIO()
        )

    monkeypatch.setattr(prices, "urlopen", fetch)
    monkeypatch.setattr(prices.time, "sleep", delays.append)
    with pytest.raises(HTTPError):
        prices.request_json(prices.AZURE_URL)
    assert requests == [prices.AZURE_URL] * 3
    assert delays == [21, 21]


@pytest.fixture
def gcp_pages():
    region = "South Carolina (us-east1)"
    spot = [
        [
            ["Machine type", "Virtual CPUs", "Memory", "Current Spot pricing (USD)"],
            [["c3d-standard-8", "8", "32 GiB", "$0.20 / 1 hour"]],
            region,
        ],
        [
            "local-ssd-pricing",
            [
                ["VM", "Current Spot pricing (USD)"],
                [["C3D", "$0.002 / 1 gibibyte hour"]],
                region,
            ],
        ],
    ]
    disk = [
        ["Type", "Price (USD)"],
        [
            ["Balanced provisioned space", "$0.001 / 1 gibibyte hour"],
            ["Hyperdisk Balanced provisioned space", "$0.003 / 1 gibibyte hour"],
            ["Local SSD provisioned space", "$0.004 / 1 gibibyte hour"],
        ],
        region,
    ]
    return {
        url: "<script>AF_initDataCallback({key: 'ds:0', data: "
        + json.dumps(payload)
        + "});</script>"
        for url, payload in (
            (prices.GCP_SPOT_URL, spot),
            (prices.GCP_DISK_URL, disk),
        )
    }


def test_collection_combines_gcp_disk_and_spot_rates(monkeypatch, mocker, gcp_pages):
    now = datetime(2026, 12, 10, tzinfo=timezone.utc)
    monkeypatch.setattr(prices, "fetch_html", gcp_pages.__getitem__)
    fetch = mocker.spy(prices, "fetch_html")
    monkeypatch.setattr(prices, "azure_spot_rates", lambda _: {"rates": []})
    monkeypatch.setattr(prices, "azure_disk_rates", lambda _: [{"usd": "0.1"}])

    spot, disk = prices.public_prices(now)

    fetch.assert_has_calls(
        [mocker.call(prices.GCP_SPOT_URL), mocker.call(prices.GCP_DISK_URL)],
        any_order=True,
    )
    assert fetch.call_count == 2
    assert spot["failures"] == {}
    assert spot["providers"]["GCP"]["rates"] == [
        {"machine_type": "c3d-standard-8", "region": "us-east1", "usd_per_hour": "0.20"}
    ]
    assert disk["gcp"]["spot_source"] == prices.GCP_SPOT_URL
    assert [(row["product"], row["usage_type"]) for row in disk["gcp"]["rates"]] == [
        ("Persistent Disk", "OnDemand"),
        ("Hyperdisk", "OnDemand"),
        ("Local SSD", "OnDemand"),
        ("Local SSD", "Spot"),
    ]


@pytest.mark.parametrize("broken_feed", ["spot/Azure", "disk/azure"])
@pytest.mark.parametrize("link", [True, False, 7, [], {}])
def test_collection_isolates_invalid_azure_page_links(
    monkeypatch, gcp_pages, azure_spot_item, azure_disk_item, broken_feed, link
):
    def request(url):
        query = parse_qs(urlsplit(url).query)["$filter"][0]
        is_spot = query == prices.AZURE_FILTER
        feed = "spot/Azure" if is_spot else "disk/azure"
        row = azure_spot_item if is_spot else azure_disk_item
        return {"Items": [row], "NextPageLink": link if feed == broken_feed else ""}

    monkeypatch.setattr(prices, "request_json", request)
    monkeypatch.setattr(prices, "fetch_html", gcp_pages.__getitem__)

    spot, disk = prices.public_prices(datetime(2026, 12, 10, tzinfo=timezone.utc))

    assert spot["failures"] == {
        broken_feed: "Azure NextPageLink must be a string or null"
    }
    assert "GCP" in spot["providers"] and "gcp" in disk
    assert ("Azure" in spot["providers"]) == (broken_feed != "spot/Azure")
    assert ("azure" in disk) == (broken_feed != "disk/azure")


@pytest.mark.parametrize("error", [OSError("Spot unavailable"), IncompleteRead(b"")])
def test_collection_keeps_gcp_disk_rates_when_spot_fetch_fails(
    monkeypatch, gcp_pages, error
):
    def fetch(url):
        if url == prices.GCP_SPOT_URL:
            raise error
        return gcp_pages[url]

    monkeypatch.setattr(prices, "fetch_html", fetch)
    monkeypatch.setattr(prices, "azure_spot_rates", lambda _: {"rates": []})
    monkeypatch.setattr(prices, "azure_disk_rates", lambda _: [{"usd": "0.1"}])

    spot, disk = prices.public_prices(datetime(2026, 12, 10, tzinfo=timezone.utc))

    assert set(spot["failures"]) == {"spot/GCP", "disk/gcp-local-ssd-spot"}
    assert set(spot["providers"]) == {"Azure"}
    assert set(disk) == {"azure", "gcp"}
    assert "spot_source" not in disk["gcp"]
    assert {row["product"] for row in disk["gcp"]["rates"]} == {
        "Persistent Disk",
        "Hyperdisk",
        "Local SSD",
    }
    assert {row["usage_type"] for row in disk["gcp"]["rates"]} == {"OnDemand"}


@pytest.mark.parametrize(
    "failure", ["fetch", "missing-paid-tier", "unreadable-paid-tier"]
)
def test_collection_keeps_spot_ssd_when_gcp_on_demand_fails(
    monkeypatch, gcp_pages, failure
):
    def fetch(url):
        if url != prices.GCP_DISK_URL:
            return gcp_pages[url]
        if failure == "fetch":
            raise OSError("On-demand disk page unavailable")
        paid_price = ', "Unavailable"' if failure == "unreadable-paid-tier" else ""
        return gcp_pages[url].replace(
            '"$0.003 / 1 gibibyte hour"',
            '"0 gibibyte month free", "$0 (Free) / 1 gibibyte hour", '
            '"3000 gibibyte month or more"' + paid_price,
        )

    monkeypatch.setattr(prices, "fetch_html", fetch)
    monkeypatch.setattr(prices, "azure_spot_rates", lambda _: {"rates": []})
    monkeypatch.setattr(prices, "azure_disk_rates", lambda _: [{"usd": "0.1"}])

    spot, disk = prices.public_prices(datetime(2026, 12, 10, tzinfo=timezone.utc))

    (message,) = spot["failures"].values()
    assert set(spot["failures"]) == {"disk/gcp"}
    if failure != "fetch":
        assert "Incomplete Google disk tiers" in message
    assert set(spot["providers"]) == {"Azure", "GCP"}
    assert disk["gcp"]["source"] == prices.GCP_SPOT_URL
    (rate,) = disk["gcp"]["rates"]
    assert (rate["product"], rate["usage_type"], rate["usd"]) == (
        "Local SSD",
        "Spot",
        "0.002",
    )


if __name__ == "__main__":
    mozunit.main()
