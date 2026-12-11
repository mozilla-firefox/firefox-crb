# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

from datetime import datetime, timezone

import mozunit
from tryselect import cost_reference_prices as prices


def test_azure_retail_prices_accept_utc_z_dates(monkeypatch):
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
    monkeypatch.setattr(prices, "request_json", lambda _: {"Items": [spot, disk, disk]})
    assert prices.azure_spot_rates(now)["rates"] == [
        {"machine_type": "Standard_D2", "region": "eastus", "usd_per_hour": "0.1"}
    ]
    assert [row["meter"] for row in prices.azure_disk_rates(now)] == ["S10 Disk"]


if __name__ == "__main__":
    mozunit.main()
