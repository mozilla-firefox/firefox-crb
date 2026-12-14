# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import sys
from datetime import date, datetime
from pathlib import Path

import mozunit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from accessibility_cohorts import (  # noqa: E402
    COHORTS,
    build_cohort_membership_sql,
    build_cohort_population_sql,
)
from bhr_collection import build_query_sql  # noqa: E402
from ping_window import build_ping_window_filter  # noqa: E402

START = date(2026, 10, 12)
END = date(2026, 10, 13)


def _collapsed(sql):
    return " ".join(sql.split())


def test_cohort_membership_uses_the_hang_report_window():
    hang_sql = build_query_sql(START, END, 5000)
    cohort_sql = build_cohort_membership_sql(START, END)
    window = build_ping_window_filter(START, END)
    assert window in hang_sql
    assert window in cohort_sql
    assert "FARM_FINGERPRINT" not in cohort_sql


def test_cohort_membership_filters_on_the_clustered_channel():
    sql = build_cohort_membership_sql(START, END)
    assert "AND normalized_channel = 'nightly'" in sql
    assert "app_channel" not in sql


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
    assert "NULLIF(client_info.client_id, '') IS NOT NULL" in sql


def test_a11y_active_is_the_engine_or_the_theme():
    sql = _collapsed(build_cohort_membership_sql(START, END))
    assert (
        "LOGICAL_OR(instantiator IS NOT NULL OR ARRAY_LENGTH(consumers) > 0) "
        "AS engine_active"
    ) in sql
    assert "IF(engine_active OR theme, ['a11y_active'], [])" in sql


def test_a11y_inactive_needs_both_signals_observed():
    sql = _collapsed(build_cohort_membership_sql(START, END))
    assert (
        "IF( NOT engine_active AND NOT theme AND os IN ('Windows', 'Darwin'), "
        "['a11y_inactive'], [] )"
    ) in sql


def test_theme_is_read_on_every_platform():
    sql = _collapsed(build_cohort_membership_sql(START, END))
    assert (
        "( SELECT LOGICAL_OR(theme.value) "
        "FROM UNNEST(metrics.labeled_boolean.a11y_theme) AS theme ) AS theme"
    ) in sql
    assert "IF(theme, ['theme_on'], [])" in sql


def test_recognized_at_matches_the_accessibility_clients_definition():
    sql = _collapsed(build_cohort_membership_sql(START, END))
    assert (
        "instantiator IN ('jfw.exe', 'magnify.exe', 'narrator.exe', 'nvda.exe', "
        "'osk.exe', 'sapisvr.exe', 'snova.exe', 'tabtip.exe', 'voiceover', "
        "'zt.exe')"
    ) in sql
    assert "WHERE consumer IN (0, 1, 2, 3, 4, 5, 6, 7)" in sql
    assert "IF(recognized_at, ['recognized_at'], [])" in sql


def test_every_cohort_is_assigned():
    sql = build_cohort_membership_sql(START, END)
    assert {c for c in COHORTS if f"['{c}']" in sql} == set(COHORTS)


def test_population_counts_each_client_once_per_membership():
    sql = build_cohort_population_sql(START, END)
    assert build_cohort_membership_sql(START, END) in sql
    assert "CROSS JOIN UNNEST(cohorts)" in sql
    assert "SELECT build_date, os, cohort, COUNT(*) AS population" in sql
    assert "GROUP BY build_date, os, cohort" in sql
    assert "HAVING population >= 50" in sql


if __name__ == "__main__":
    mozunit.main()
