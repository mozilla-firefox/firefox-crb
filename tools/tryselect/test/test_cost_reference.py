# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

from datetime import datetime, timedelta, timezone
from decimal import Decimal

import mozunit
import requests
from tryselect import cost_reference, cost_report, costs, disk_costs
from tryselect import publish_cost_reference as publisher


def test_taskcluster_cost_reference_round_trip(monkeypatch, tmp_path):
    now = datetime.now(timezone.utc)
    today = now.date()
    yesterday = today - timedelta(days=1)
    pool = "gecko-1/example"

    def spot(day, rate):
        return {
            "date": day.isoformat(),
            "providers": {
                "GCP": {
                    "rates": [
                        {
                            "machine_type": "c3d-standard-8",
                            "region": "us-east1",
                            "usd_per_hour": rate,
                        }
                    ]
                }
            },
        }

    disk = {
        "date": yesterday.isoformat(),
        "provider": "gcp",
        "currency": "USD",
        "rates": [
            {
                "region": "us-east1",
                "meter": "Balanced provisioned space",
                "usage_type": "OnDemand",
                "unit": "gibibyte hour",
                "tier_minimum": 0,
                "usd": "0.001",
            }
        ],
    }
    history = {
        (cost_reference.SPOT, yesterday): spot(yesterday, "0.10"),
        ("disk-gcp.json", yesterday): disk,
    }
    monkeypatch.setattr(publisher, "public_prices", lambda _: (spot(today, "0.30"), {}))
    monkeypatch.setattr(
        publisher, "historical", lambda filename, day: history.get((filename, day), {})
    )
    monkeypatch.setattr(
        publisher,
        "launch_configs",
        lambda: {
            pool: {
                "provider_id": "fxci-level3-gcp",
                "configs": [
                    {
                        "machineType": "c3d-standard-8",
                        "region": "us-east1",
                        "disks": [
                            {
                                "type": "PERSISTENT",
                                "initializeParams": {
                                    "diskSizeGb": 32,
                                    "diskType": "pd-balanced",
                                },
                            }
                        ],
                    }
                ],
            }
        },
    )
    monkeypatch.setattr(
        publisher, "duration_reference", lambda _: ({}, {"window_end": str(yesterday)})
    )
    publisher.publish(tmp_path, now)

    urls = {
        cost_reference.artifact_url(name, today): path.read_bytes()
        for path in tmp_path.iterdir()
        if (name := path.name)
    }

    def request(url, **kwargs):
        response = requests.Response()
        response.url = url
        response.status_code = 200 if url in urls else 404
        response._content = urls.get(url, b"")
        return response

    monkeypatch.setenv("MACH_TRY_COST_REFERENCE", "taskcluster")
    monkeypatch.delenv("MACH_TRY_COST_TASKCLUSTER_INDEX", raising=False)
    monkeypatch.setattr(requests, "get", request)
    reference = costs.load_estimate_reference()
    key = ("GCP", "c3d-standard-8", "us-east1")
    assert costs.average_rates(reference["spot"]["weekly_csv"])[key[:2]] == Decimal(
        "0.20"
    )
    assert reference["spot"]["days_covered"] == [str(yesterday), str(today)]
    assert reference["disk_prices"]["gcp"] == disk
    assert reference["task_durations"]["window_end"] == str(yesterday)
    assert cost_report.daily_rates(today, None)[key] == Decimal("0.30")
    assert pool in disk_costs.historical_launches(today, {pool})
    # A prior disk price can serve an estimate but cannot become today's report price.
    assert disk_costs.rate_history("GCP", [today]) == {}
    assert not (tmp_path / "disk-gcp.json").exists()


if __name__ == "__main__":
    mozunit.main()
