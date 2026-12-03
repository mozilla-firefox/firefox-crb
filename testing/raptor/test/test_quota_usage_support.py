# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import sys

import mozunit

here = os.path.abspath(os.path.dirname(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(here), "raptor"))
sys.path.insert(
    0, os.path.join(os.path.dirname(here), "browsertime", "support-scripts")
)

from quota_usage import QuotaUsage  # noqa: E402

TEST = {"unit": "bytes", "alert_threshold": 0.01, "lower_is_better": True}


def _summarize(replicates):
    support = QuotaUsage()
    test = dict(TEST, measurements={"usage_bytes": replicates})
    suite = {"subtests": {}}
    support.summarize_test(test, suite)
    return suite


def test_handle_result_collects_usage_bytes():
    support = QuotaUsage()
    bt_result = {"measurements": {}}
    raw = {"extras": [{"custom_data": {"usage_bytes": 42}}, {"custom_data": {}}]}
    support.handle_result(bt_result, raw)
    assert bt_result["measurements"] == {"usage_bytes": [42]}


def test_usage_is_reported_in_both_directions():
    suite = _summarize([688153])
    directions = {s["name"]: s["lowerIsBetter"] for s in suite["subtests"]}
    assert directions == {"usage_bytes": True, "usage_bytes-rev": False}
    for subtest in suite["subtests"]:
        assert subtest["value"] == 688153
        assert subtest["unit"] == "bytes"
        assert subtest["alertThreshold"] == 0.01
        assert subtest["shouldAlert"] is True


def test_no_measurement_reports_no_subtests():
    assert _summarize([])["subtests"] == []


if __name__ == "__main__":
    mozunit.main()
