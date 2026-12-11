# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

from datetime import timedelta

_SUBMISSION_PADDING_DAYS = 5


def build_ping_window_filter(start_date, end_date):
    """Match pings for the BHR build range and each build's submission window."""
    submission_start = start_date - timedelta(days=_SUBMISSION_PADDING_DAYS)
    submission_end = end_date + timedelta(days=_SUBMISSION_PADDING_DAYS)
    build_date = "SAFE.PARSE_DATE('%Y%m%d', SUBSTR(client_info.app_build, 1, 8))"
    return f"""submission_timestamp BETWEEN '{submission_start:%Y-%m-%d}' AND '{submission_end:%Y-%m-%d}'
      AND SUBSTR(client_info.app_build, 1, 8) BETWEEN '{start_date:%Y%m%d}' AND '{end_date:%Y%m%d}'
      AND submission_timestamp BETWEEN
        TIMESTAMP(DATE_SUB({build_date}, INTERVAL {_SUBMISSION_PADDING_DAYS} DAY))
        AND TIMESTAMP(DATE_ADD({build_date}, INTERVAL {_SUBMISSION_PADDING_DAYS} DAY))"""
