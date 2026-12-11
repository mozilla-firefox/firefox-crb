# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import sys
from datetime import date, datetime
from pathlib import Path

import mozunit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from accessibility_cohorts import (  # noqa: E402
    build_cohort_membership_sql,
    build_cohort_population_sql,
)
from bhr_collection import build_query_sql  # noqa: E402
from ping_window import build_ping_window_filter  # noqa: E402

START = date(2026, 10, 12)
END = date(2026, 10, 13)


def test_cohort_membership_uses_the_hang_report_window():
    hang_sql = build_query_sql(START, END, 5000)
    cohort_sql = build_cohort_membership_sql(START, END)
    window = build_ping_window_filter(START, END)
    assert window in hang_sql
    assert window in cohort_sql
    assert "client_info.app_channel = 'nightly'" in cohort_sql
    assert "FARM_FINGERPRINT" not in cohort_sql


def test_ping_window_uses_calendar_dates_and_per_build_padding():
    same_day = build_ping_window_filter(START, START)
    across_days = build_ping_window_filter(START, datetime(2026, 10, 13, 17, 30))
    assert "BETWEEN '2026-10-07' AND '2026-10-17'" in same_day
    assert "BETWEEN '2026-10-07' AND '2026-10-18'" in across_days
    assert "BETWEEN '20261012' AND '20261013'" in across_days
    assert "INTERVAL 5 DAY" in across_days


def test_cohort_membership_deduplicates_observations_before_expanding_cohorts():
    sql = build_cohort_membership_sql(START, END)
    assert "SUBSTR(client_info.app_build, 1, 8) AS build_date" in sql
    assert "GROUP BY client_id, build_date, os" in sql
    assert "SPLIT(metrics.string.a11y_instantiators, '|')" in sql
    assert "DISTINCT CASE" in sql
    assert "FROM UNNEST(instantiators)" in sql
    assert "NULLIF(client_info.client_id, '') IS NOT NULL" in sql


def test_unrecognized_instantiators_only_contribute_an_engine_signal():
    sql = build_cohort_membership_sql(START, END)
    assert "LOGICAL_OR(instantiator IS NOT NULL OR has_consumer)" in sql
    assert "instantiator IN ('nvda.exe', 'narrator.exe', 'magnify.exe')" in sql
    assert "os = 'Darwin' AND instantiator = 'voiceover'" in sql
    assert "END IGNORE NULLS" in sql


def test_cohort_membership_distinguishes_false_hcm_from_missing():
    sql = build_cohort_membership_sql(START, END)
    assert "metrics.labeled_boolean.a11y_theme" in sql
    assert "SELECT LOGICAL_OR(theme.value)" in sql
    assert "WHEN NOT hcm THEN ['hcm_off']" in sql
    assert "WHEN os IN ('Windows', 'Linux') THEN ['hcm_unknown']" in sql
    assert "client_info.os = 'Windows' AND EXISTS" in sql
    assert "WHERE bucket.value > 0" in sql
    assert "['no_engine_signal']" in sql


def test_population_counts_each_client_once_per_membership():
    sql = build_cohort_population_sql(START, END)
    assert build_cohort_membership_sql(START, END) in sql
    assert "CROSS JOIN UNNEST(cohorts)" in sql
    assert "SELECT build_date, os, cohort, COUNT(*) AS population" in sql
    assert "GROUP BY build_date, os, cohort" in sql
    assert "HAVING population >= 50" in sql


if __name__ == "__main__":
    mozunit.main()
