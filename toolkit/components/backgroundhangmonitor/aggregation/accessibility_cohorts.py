# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

from ping_window import build_ping_window_filter

_METRICS_TABLE = "moz-fx-data-shared-prod.firefox_desktop.metrics"


def build_cohort_membership_sql(start_date, end_date):
    """Return internal SQL with one row per Nightly client, build, and OS.

    Join hangs on (client_id, app_build, os) before expanding cohorts. Clients
    can belong to several cohorts, but appear only once in each. Membership
    reflects signals seen in the build window, including settings that changed
    during it. An absent engine signal does not mean the engine was disabled.
    Keep client IDs and instantiator names inside the restricted query.
    """
    return f"""
    WITH observations AS (
      SELECT
        client_info.client_id AS client_id,
        client_info.app_build AS app_build,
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
        app_build,
        os,
        LOGICAL_OR(instantiator IS NOT NULL OR has_consumer) AS engine_observed,
        LOGICAL_OR(hcm) AS hcm,
        ARRAY_AGG(
          DISTINCT IF(
            instantiator = '(failed to retrieve client image name)', NULL, instantiator
          ) IGNORE NULLS
        ) AS instantiators
      FROM observations
      GROUP BY client_id, app_build, os
    )
    SELECT
      client_id,
      app_build,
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
    """Count the same cohorts over all Nightly metrics clients, without BHR sampling."""
    return f"""
    WITH membership AS ({build_cohort_membership_sql(start_date, end_date)})
    SELECT app_build, os, cohort, COUNT(*) AS population
    FROM membership
    CROSS JOIN UNNEST(cohorts) AS cohort
    GROUP BY app_build, os, cohort
    """
