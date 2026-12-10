# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

from datetime import date
from decimal import Decimal

import mozunit
from tryselect import disk_costs


def test_gcp_charges_boot_capacity_and_family_specific_spot_local_ssd():
    config = {
        "region": "us-east1",
        "machineType": "zones/us-east1-b/machineTypes/c4d-standard-8-lssd",
        "scheduling": {"provisioningModel": "SPOT"},
        "disks": [
            {"type": "PERSISTENT", "initializeParams": {"diskSizeGb": 60}},
            {"type": "SCRATCH", "initializeParams": {"diskType": "local-ssd"}},
        ],
    }
    size = "c4d-standard-8-lssd"
    layouts = disk_costs.parse_launches("GCP", [config])
    rates = {
        ("us-east1", "Hyperdisk Balanced provisioned space", "OnDemand", ""): Decimal(
            "0.0001"
        ),
        ("us-east1", "Local SSD provisioned space", "Spot", "All"): Decimal("0.00005"),
        ("us-east1", "Local SSD provisioned space", "Spot", "C4D"): Decimal("0.00009"),
    }
    assert disk_costs.layout_rate(layouts, rates, size, "us-east1") == Decimal(
        "0.03975"
    )
    assert disk_costs.average_rate(layouts, rates, size) == Decimal("0.03975")


def test_azure_billable_base_disk_differs_from_bundled_standard_hdd():
    os_disk = {
        "diffDiskSettings": {"option": "Local", "enableFullCaching": True},
        "managedDisk": {"storageAccountType": "StandardSSD_LRS"},
        "diskSizeGB": 128,
    }
    assert disk_costs.azure_disk(os_disk, os_disk=True) == (
        ("E10 LRS Disk", "Consumption", 1),
    )
    without_size = {key: value for key, value in os_disk.items() if key != "diskSizeGB"}
    assert disk_costs.azure_disk(without_size, os_disk=True) is None
    os_disk["managedDisk"]["storageAccountType"] = "Standard_LRS"
    assert disk_costs.azure_disk(os_disk, os_disk=True) == ()
    assert disk_costs.azure_disk(os_disk) == (("S10 LRS Disk", "Consumption", 1),)


def test_rates_convert_azure_monthly_capacity_and_preserve_paid_gcp_tier():
    day = date(2026, 12, 7)
    row = {
        "region": "eastus",
        "meter": "E10 LRS Disk",
        "usage_type": "Consumption",
        "machine_family": "",
        "unit": "1/Month",
        "tier_minimum": 0,
        "usd": "9.60",
    }
    snapshot = {
        "provider": "azure",
        "date": str(day),
        "currency": "USD",
        "rates": [row],
    }
    key = "eastus", "E10 LRS Disk", "Consumption", ""
    assert disk_costs.parse_rates(snapshot, "Azure", day)[key] == Decimal("9.60") / 730

    row.update(
        region="us-east1",
        meter="Standard provisioned space",
        usage_type="OnDemand",
        unit="gibibyte hour",
        usd="0",
    )
    snapshot["provider"] = "gcp"
    snapshot["rates"].append({**row, "tier_minimum": 30, "usd": "0.00005"})
    key = "us-east1", "Standard provisioned space", "OnDemand", ""
    assert disk_costs.parse_rates(snapshot, "GCP", day)[key] == Decimal("0.00005")


def test_conflicting_pool_layouts_are_unpriced():
    layout = {("c3d-standard-8", "us-east1"): {None, (("Balanced", "OnDemand", 75),)}}
    assert disk_costs.layout_rate(layout, {}, "c3d-standard-8", "us-east1") is None


def test_try_estimate_includes_disk_in_total_and_optimization_cost(monkeypatch, capsys):
    from types import SimpleNamespace

    from tryselect import costs

    pool = "gecko-1/linux"
    size = "c3d-standard-8"
    day = date(2026, 12, 7)
    task = SimpleNamespace(task={"provisionerId": "gecko-1", "workerType": "linux"})
    monkeypatch.setattr(costs, "task_durations", lambda *_: (day, {"build": 3600}, {}))
    amounts = costs.show_task_costs(
        None,
        {"build": task},
        {pool: {"provider_id": "fxci-level1-gcp", "instance_types": [size]}},
        {("GCP", size): Decimal("0.20")},
        {},
        False,
        "",
        day,
        summary_only=True,
        disk_rates={(pool, size): Decimal("0.015")},
    )
    assert amounts["build"] == Decimal("0.215")
    assert "Estimated cost — $0.22" in capsys.readouterr().out


def test_report_prices_storage_by_observed_region_and_run_date(monkeypatch):
    from tryselect import cost_report

    day = date(2026, 12, 7)
    pool = "gecko-1/linux"
    size = "c3d-standard-8"
    region = "us-east1"
    rate_key = region, "Balanced provisioned space", "OnDemand", ""
    layouts = {(size, region): {(("Balanced provisioned space", "OnDemand", 75),)}}
    task = {
        "task": {"provisionerId": "gecko-1", "workerType": "linux"},
        "status": {
            "runs": [{"started": f"{day}T14:00:00Z", "resolved": f"{day}T15:00:00Z"}]
        },
    }
    monkeypatch.setattr(cost_report, "fetch_json", lambda _: {"snapshots": {}})
    monkeypatch.setattr(
        cost_report, "daily_rates", lambda *_: {("GCP", size, region): Decimal("0.20")}
    )
    monkeypatch.setattr(cost_report, "run_placement", lambda *_: ("GCP", size, region))
    monkeypatch.setattr(cost_report, "load_launches", lambda _: {pool: layouts})
    monkeypatch.setattr(
        cost_report, "rate_history", lambda *_: {day: {rate_key: Decimal("0.0002")}}
    )
    runs, _, _, _ = cost_report.price_runs([task])
    assert runs[0].disk_amount == Decimal("0.015")
    assert runs[0].amount == Decimal("0.215")


def test_disk_column_distinguishes_zero_from_unknown():
    from tryselect.costs import disk_cost_label

    assert disk_cost_label(Decimal("0"), "Azure") == "—"
    assert disk_cost_label(None, "Azure") == "Unknown"
    assert disk_cost_label(Decimal("0.015"), "GCP") == "$0.01500000"
    assert disk_cost_label(None, "Hardware") == "—"


if __name__ == "__main__":
    mozunit.main()
