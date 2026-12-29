# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

# Imported as a module rather than a class: import_support_class() takes the
# first BasePythonSupport subclass it finds in this file's namespace.
import base_condprof_support

USAGE = "usage_bytes"
USAGE_REVERSED = "usage_bytes-rev"


class QuotaUsage(base_condprof_support.BaseCondprofSupport):
    """Reports the storage usage navigator.storage.estimate() returns in a
    profile the quota_usage scenario populated.

    The byte count is an exact amount, so a change in either direction is a
    defect, but perfherder files bugs for regressions only and has a single
    direction per series. The value is therefore reported twice: `usage_bytes`
    as lower-is-better, where an increase is the regression, and
    `usage_bytes-rev` as higher-is-better, where a decrease is. Every change
    thus files one regression, paired with an improvement in the other series.
    """

    def handle_result(self, bt_result, raw_result, last_result=False, **kwargs):
        for extras in raw_result.get("extras", []):
            value = extras.get("custom_data", {}).get(USAGE)
            if value is not None:
                bt_result["measurements"].setdefault(USAGE, []).append(value)

    def summarize_test(self, test, suite, **kwargs):
        suite["type"] = "pageload"
        if suite["subtests"] == {}:
            suite["subtests"] = []
        replicates = test["measurements"].get(USAGE, [])
        if not replicates:
            return
        for name, lower_is_better in ((USAGE, True), (USAGE_REVERSED, False)):
            subtest = self._build_standard_subtest(test, replicates, name)
            # The helper falls back to the manifest for a false value.
            subtest["lowerIsBetter"] = lower_is_better
            suite["subtests"].append(subtest)
