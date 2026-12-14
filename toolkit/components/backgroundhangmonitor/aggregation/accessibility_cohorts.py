# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

from ping_window import build_ping_window_filter

_METRICS_TABLE = "mozdata.firefox_desktop.metrics"
_MIN_COHORT_POPULATION = 50

# The assistive technology recognized by the Accessibility team's client counts
# (bigquery-etl telemetry_derived.accessibility_clients_v1), so both agree.
RECOGNIZED_AT_CONSUMERS = (0, 1, 2, 3, 4, 5, 6, 7)
RECOGNIZED_AT_INSTANTIATORS = (
    "jfw.exe",
    "magnify.exe",
    "narrator.exe",
    "nvda.exe",
    "osk.exe",
    "sapisvr.exe",
    "snova.exe",
    "tabtip.exe",
    "voiceover",
    "zt.exe",
)

_ENGINE_OBSERVABLE_OS = ("Windows", "Darwin")

# A client can be in several cohorts.
#   a11y_active: the engine was instantiated or the OS accessibility theme was on.
#   a11y_inactive: neither, where both are observable; the comparison baseline.
#   engine_active: the engine was instantiated, by AT or any other software.
#   theme_on: Windows high contrast, a Linux high-contrast theme, or macOS
#     Increase Contrast.
#   recognized_at: RECOGNIZED_AT_CONSUMERS or RECOGNIZED_AT_INSTANTIATORS.
COHORTS = (
    "all",
    "a11y_active",
    "a11y_inactive",
    "engine_active",
    "theme_on",
    "recognized_at",
)


def _sql_list(values):
    return ", ".join(f"'{v}'" if isinstance(v, str) else str(v) for v in values)


def build_cohort_membership_sql(start_date, end_date):
    """Return restricted SQL with one row per Nightly client, build date, and OS.

    Join on (client_id, build_date, os) before expanding cohorts, so several
    metrics pings from one client never multiply its hangs. A signal seen in
    any of the client's pings for that build date counts. A missing theme keeps
    the client out of both a11y_active and a11y_inactive unless the engine ran.

    Keep client IDs in the query. Production needs an authorized source for
    this join before the BHR cron service account can use it.
    """
    return f"""
    WITH observations AS (
      SELECT
        client_info.client_id AS client_id,
        SUBSTR(client_info.app_build, 1, 8) AS build_date,
        client_info.os AS os,
        NULLIF(
          LOWER(TRIM(SPLIT(metrics.string.a11y_instantiators, '|')[SAFE_OFFSET(0)])),
          ''
        ) AS instantiator,
        ARRAY(
          SELECT CAST(bucket.key AS INT64)
          FROM UNNEST(metrics.custom_distribution.a11y_consumers.values) AS bucket
          WHERE bucket.value > 0
        ) AS consumers,
        (
          SELECT LOGICAL_OR(theme.value)
          FROM UNNEST(metrics.labeled_boolean.a11y_theme) AS theme
        ) AS theme
      FROM `{_METRICS_TABLE}`
      WHERE {build_ping_window_filter(start_date, end_date)}
        AND normalized_channel = 'nightly'
        AND NULLIF(client_info.client_id, '') IS NOT NULL
        AND client_info.os IS NOT NULL
    ), clients AS (
      SELECT
        client_id,
        build_date,
        os,
        LOGICAL_OR(instantiator IS NOT NULL OR ARRAY_LENGTH(consumers) > 0)
          AS engine_active,
        LOGICAL_OR(theme) AS theme,
        LOGICAL_OR(
          instantiator IN ({_sql_list(RECOGNIZED_AT_INSTANTIATORS)})
          OR EXISTS (
            SELECT 1 FROM UNNEST(consumers) AS consumer
            WHERE consumer IN ({_sql_list(RECOGNIZED_AT_CONSUMERS)})
          )
        ) AS recognized_at
      FROM observations
      GROUP BY client_id, build_date, os
    )
    SELECT
      client_id,
      build_date,
      os,
      ARRAY_CONCAT(
        ['all'],
        IF(engine_active OR theme, ['a11y_active'], []),
        IF(
          NOT engine_active AND NOT theme
            AND os IN ({_sql_list(_ENGINE_OBSERVABLE_OS)}),
          ['a11y_inactive'],
          []
        ),
        IF(engine_active, ['engine_active'], []),
        IF(theme, ['theme_on'], []),
        IF(recognized_at, ['recognized_at'], [])
      ) AS cohorts
    FROM clients
    """


def build_cohort_population_sql(start_date, end_date):
    """Count unsampled Nightly metrics clients and suppress small cohort cells."""
    return f"""
    WITH membership AS ({build_cohort_membership_sql(start_date, end_date)})
    SELECT build_date, os, cohort, COUNT(*) AS population
    FROM membership
    CROSS JOIN UNNEST(cohorts) AS cohort
    GROUP BY build_date, os, cohort
    HAVING population >= {_MIN_COHORT_POPULATION}
    """
