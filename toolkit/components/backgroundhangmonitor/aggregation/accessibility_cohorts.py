# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

from ping_window import build_ping_window_filter

_METRICS_TABLE = "mozdata.firefox_desktop.metrics"
_MIN_COHORT_POPULATION = 50


def build_cohort_membership_sql(start_date, end_date):
    """Return restricted SQL with one row per Nightly client, build date, and OS.

    Join on (client_id, build_date, os) before expanding cohorts. Grouping by
    build date also gives hangs a match when the client reports its metrics
    on a different build from that date. Instantiator signals can include
    activation attempts. Missing signals are inconclusive.

    The HCM cohorts describe the OS theme seen during the window, independent
    of Firefox's document color setting. macOS Increase Contrast is separate.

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
        client_info.os = 'Windows' AND EXISTS (
          SELECT 1
          FROM UNNEST(metrics.custom_distribution.a11y_consumers.values) AS bucket
          WHERE bucket.value > 0
        ) AS has_consumer,
        IF(client_info.os IN ('Windows', 'Linux'), (
          SELECT LOGICAL_OR(theme.value)
          FROM UNNEST(metrics.labeled_boolean.a11y_theme) AS theme
          WHERE theme.key IN ('default', 'always', 'never')
        ), NULL) AS hcm
      FROM `{_METRICS_TABLE}`
      WHERE {build_ping_window_filter(start_date, end_date)}
        AND client_info.app_channel = 'nightly'
        AND NULLIF(client_info.client_id, '') IS NOT NULL
        AND client_info.os IS NOT NULL
    ), clients AS (
      SELECT
        client_id,
        build_date,
        os,
        LOGICAL_OR(instantiator IS NOT NULL OR has_consumer) AS engine_observed,
        LOGICAL_OR(hcm) AS hcm,
        ARRAY_AGG(
          DISTINCT CASE
            WHEN os = 'Windows'
              AND instantiator IN ('nvda.exe', 'narrator.exe', 'magnify.exe')
              THEN instantiator
            WHEN os = 'Darwin' AND instantiator = 'voiceover' THEN instantiator
          END IGNORE NULLS
        ) AS instantiators
      FROM observations
      GROUP BY client_id, build_date, os
    )
    SELECT
      client_id,
      build_date,
      os,
      ARRAY_CONCAT(
        ['all'],
        CASE
          WHEN engine_observed THEN ['engine_observed']
          WHEN os IN ('Windows', 'Darwin') THEN ['no_engine_signal']
          ELSE []
        END,
        CASE
          WHEN hcm THEN ['hcm_on']
          WHEN NOT hcm THEN ['hcm_off']
          WHEN os IN ('Windows', 'Linux') THEN ['hcm_unknown']
          ELSE []
        END,
        ARRAY(
          SELECT CONCAT('instantiator:', name)
          FROM UNNEST(instantiators) AS name
          ORDER BY name
        )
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
