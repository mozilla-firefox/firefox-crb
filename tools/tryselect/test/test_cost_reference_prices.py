# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import json
from datetime import datetime, timezone
from http.client import IncompleteRead
from io import BytesIO

import mozunit
import pytest
from tryselect import cost_reference_prices as prices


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
def test_azure_retail_prices_skip_invalid_rows(monkeypatch, invalid_field):
    class Python310Datetime(datetime):
        @classmethod
        def fromisoformat(cls, value):
            if value.endswith("Z"):
                raise ValueError(f"Invalid isoformat string: {value!r}")
            return super().fromisoformat(value)

    monkeypatch.setattr(prices, "datetime", Python310Datetime)
    now = datetime(2026, 12, 10, tzinfo=timezone.utc)
    common = {
        "effectiveStartDate": "2026-11-01T00:00:00Z",
        "currencyCode": "USD",
        "isPrimaryMeterRegion": True,
        "armRegionName": "eastus",
        "tierMinimumUnits": 0,
        "retailPrice": 0.1,
    }
    spot = {
        **common,
        "armSkuName": "Standard_D2",
        "unitOfMeasure": "1 Hour",
        "type": "DevTestConsumption",
        "productName": "Virtual Machines Windows",
        "meterName": "D2 Spot",
    }
    disk = {
        **common,
        "type": "Consumption",
        "skuId": "disk",
        "productName": "Standard Managed Disks",
        "meterName": "S10 Disk",
        "meterId": "meter",
        "unitOfMeasure": "1/Month",
    }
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


def test_azure_get_identifies_tryselect(monkeypatch):
    def fetch(request, *, timeout):
        assert request.get_method() == "GET"
        assert request.get_header("User-agent") == "Firefox mach try cost"
        assert not request.has_header("Content-type")
        return BytesIO(b'{"Items": []}')

    monkeypatch.setattr(prices, "urlopen", fetch)
    assert prices.request_json(prices.AZURE_URL) == {"Items": []}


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


def test_collection_combines_gcp_disk_and_spot_rates(monkeypatch, gcp_pages):
    now = datetime(2026, 12, 10, tzinfo=timezone.utc)
    monkeypatch.setattr(prices, "fetch_html", gcp_pages.__getitem__)
    monkeypatch.setattr(prices, "azure_spot_rates", lambda _: {"rates": []})
    monkeypatch.setattr(prices, "azure_disk_rates", lambda _: [{"usd": "0.1"}])

    spot, disk = prices.public_prices(now)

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


if __name__ == "__main__":
    mozunit.main()
