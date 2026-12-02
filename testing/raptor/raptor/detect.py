# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Support for the detect modes.

In a detect mode, each test is run on two builds by the same task, on the same
machine: the build being tested (new), and a build to compare it against
(base). The difference between their results says more about the builds than a
comparison against results gathered on another machine at another time.

The two sets of results are compared with the `mwu` CI detector from
mozdetect.

The modes are:
    * sequence: each test is run on the build being tested, and then on the
      base build.
"""

import json
import math
import os
import statistics
import threading

from logger.logger import RaptorLogger

LOG = RaptorLogger(component="raptor-detect")

DETECT_BASE_DIR = "detect-base"
DETECT_COMPARISON_FILE = "detect-comparison.json"
DETECTOR_NAME = "mwu"

COMPARED = "compared"
VALUE_ONLY = "value-only"
SKIPPED = "skipped"
NO_CHANGE = "no change"
INCONCLUSIVE = "inconclusive"

REPLICATES = "replicates"
BROWSER_CYCLES = "browser cycles"

# The detector can't report a change from fewer samples than this, whatever
# the difference between them is.
MIN_BROWSER_CYCLES = 8

# How many browser cycles the tests that restart the browser run at least on
# each build in a detect mode. A change of a few percent only gets detected
# reliably with this many of them.
DETECT_BROWSER_CYCLES = 20

# How many measurements of a test have to regress for the run to fail. A test
# sets another number with `detect_min_regressions` in its manifest.
DETECT_MIN_REGRESSIONS = 1


class DetectError(Exception):
    pass


def _import_mozdetect():
    """Imports mozdetect from a thread of its own.

    Something that it depends on holds on to the stack it's first imported
    from. Importing it from where it's needed would keep the Raptor object on
    that stack alive until the interpreter shuts down, which is too late for
    its profile to be cleaned up.

    :return str: Why it could not be imported, empty if it was.
    """
    failures = []

    def _import():
        try:
            import mozdetect  # noqa: F401
        except ImportError as e:
            failures.append(str(e))

    thread = threading.Thread(target=_import, name="detect-mozdetect-import")
    thread.start()
    thread.join()
    return failures[0] if failures else ""


def get_detector():
    """Returns the mozdetect detector used to compare the two builds."""
    failure = _import_mozdetect()
    if failure:
        raise DetectError(
            "mozdetect is required by the detect modes, but it could not be imported "
            f"({failure}). Run again with --clean to rebuild the Raptor virtualenv "
            "with it."
        )
    from mozdetect import get_detectors

    return get_detectors("ci")[DETECTOR_NAME]()


def get_build_info(binary):
    """Returns what is known about the build that a binary comes from."""
    import mozversion

    info = {"binary": binary}
    try:
        version = mozversion.get_version(binary=binary)
    except Exception as e:
        LOG.info(f"Could not get the build information of {binary}: {e}")
        return info
    for field in ("version", "buildid", "changeset", "repository"):
        info[field] = version.get(f"application_{field}")
    return info


def _finite(value):
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict):
        return {key: _finite(val) for key, val in value.items()}
    return value


def _suite_key(suite):
    return (suite["name"], tuple(sorted(suite.get("extraOptions", []))))


def _summarize_browser_cycles(replicates, browser_cycles):
    """Returns the median of the replicates of each browser cycle.

    The replicates of a browser cycle come from the same browser session, so
    they are not independent samples of a build: they spread far more than the
    cycles do from each other, and what sets a session apart from another
    would be taken for a difference between the builds. The browser cycles are
    what gets compared when a test has more than one.

    :param list replicates: The replicates, in the order they were measured.
    :param int browser_cycles: How many browser cycles the replicates come from.

    :return list: The medians, or None if the replicates can't be split evenly
        into several browser cycles.
    """
    if not browser_cycles or browser_cycles < 2 or len(replicates) % browser_cycles:
        return None
    size = len(replicates) // browser_cycles
    return [
        statistics.median(replicates[start : start + size])
        for start in range(0, len(replicates), size)
    ]


def _compare_measurement(detector, base, new, lower_is_better, browser_cycles=None):
    """Compares a measurement of the base build against the one of the new build.

    :param detector: The mozdetect detector to compare the replicates with.
    :param dict base: The suite, or subtest of the base build. None if the base
        build didn't produce it.
    :param dict new: The suite, or subtest of the new build.
    :param bool lower_is_better: Whether a drop in the measurement is an improvement.
    :param int browser_cycles: How many browser cycles the replicates come from.

    :return dict: The outcome of the comparison, None if there is nothing in
        the measurement to compare.
    """
    if base is None:
        return {"status": SKIPPED, "reason": "missing from the base results"}

    base_replicates = base.get("replicates") or []
    new_replicates = new.get("replicates") or []
    if base_replicates and new_replicates:
        compared = BROWSER_CYCLES
        groups = [
            _summarize_browser_cycles(replicates, browser_cycles)
            for replicates in (base_replicates, new_replicates)
        ]
        if None in groups:
            compared = REPLICATES
            groups = [base_replicates, new_replicates]

        comparison = detector.detect_changes(
            groups=groups, lower_is_better=lower_is_better
        )
        if comparison is not None:
            if comparison.changed:
                detector.describe_distributions(comparison, groups=groups)
            result = {
                "status": COMPARED,
                "compared": compared,
                **_finite(comparison.as_dict()),
            }
            # Without enough samples the detector can't report a change, so
            # not finding one says nothing about the builds.
            if (
                result["direction"] == NO_CHANGE
                and min(len(group) for group in groups) < MIN_BROWSER_CYCLES
            ):
                result["direction"] = INCONCLUSIVE
            if not result.get("base_median"):
                result["delta_percentage"] = None
            return result

    base_value, new_value = base.get("value"), new.get("value")
    if base_value is None or new_value is None:
        if "replicates" in new or "replicates" in base:
            return {"status": SKIPPED, "reason": "missing replicates"}
        return None

    # A single value from each build can't be tested, but the size of the
    # difference between them is still worth showing.
    return {
        "status": VALUE_ONLY,
        "base_value": base_value,
        "new_value": new_value,
        "delta_percentage": (
            (new_value - base_value) / base_value * 100 if base_value else None
        ),
    }


def compare(base_data, new_data, detector=None, browser_cycles=None):
    """Compares the results of the two builds of a detect mode run.

    :param dict base_data: The perfherder data of the base build.
    :param dict new_data: The perfherder data of the new build.
    :param detector: The mozdetect detector to compare the replicates with.
    :param dict browser_cycles: The number of browser cycles that each suite ran.

    :return list: A comparison for each of the suites, and subtests of the new
        build that could be compared.
    """
    if detector is None:
        detector = get_detector()

    base_suites = {_suite_key(suite): suite for suite in base_data.get("suites", [])}
    comparisons = []

    for new_suite in new_data.get("suites", []):
        base_suite = base_suites.get(_suite_key(new_suite))
        measurements = [(None, base_suite, new_suite)]
        if base_suite is not None:
            base_subtests = {
                subtest["name"]: subtest for subtest in base_suite.get("subtests", [])
            }
            for new_subtest in new_suite.get("subtests", []):
                measurements.append((
                    new_subtest["name"],
                    base_subtests.get(new_subtest["name"]),
                    new_subtest,
                ))

        for subtest_name, base, new in measurements:
            lower_is_better = new.get(
                "lowerIsBetter", new_suite.get("lowerIsBetter", True)
            )
            try:
                comparison = _compare_measurement(
                    detector,
                    base,
                    new,
                    lower_is_better,
                    browser_cycles=(browser_cycles or {}).get(new_suite["name"]),
                )
            except Exception as e:
                comparison = {"status": SKIPPED, "reason": f"{type(e).__name__}: {e}"}
            if comparison is None:
                continue
            comparisons.append({
                "suite": new_suite["name"],
                "subtest": subtest_name,
                "extraOptions": new_suite.get("extraOptions", []),
                "unit": new.get("unit", new_suite.get("unit")),
                "lowerIsBetter": lower_is_better,
                **comparison,
            })

    return comparisons


def summarize(comparisons):
    """Counts the outcomes of the comparisons of the two builds."""
    summary = {
        "regression": 0,
        "improvement": 0,
        NO_CHANGE: 0,
        INCONCLUSIVE: 0,
        VALUE_ONLY: 0,
        SKIPPED: 0,
    }
    for comparison in comparisons:
        if comparison["status"] == COMPARED:
            direction = comparison["direction"]
            summary[direction] = summary.get(direction, 0) + 1
        else:
            summary[comparison["status"]] += 1
    return summary


def find_failures(comparisons, min_regressions=None):
    """Returns the suites that regressed enough for the run to fail.

    :param list comparisons: The comparisons of the two builds.
    :param dict min_regressions: How many measurements of a suite have to
        regress for it to fail, for the suites that set it.

    :return dict: The measurements that regressed, for each of those suites.
    """
    regressions = {}
    for comparison in comparisons:
        if comparison["status"] == COMPARED and comparison["direction"] == "regression":
            regressions.setdefault(comparison["suite"], []).append(
                comparison["subtest"] or comparison["suite"]
            )

    failures = {}
    for suite, names in regressions.items():
        needed = (min_regressions or {}).get(suite, DETECT_MIN_REGRESSIONS)
        LOG.info(
            f"{suite} regressed in {len(names)} measurement(s), "
            f"the run fails from {needed}: {', '.join(names)}"
        )
        if len(names) >= needed:
            failures[suite] = names
    return failures


def _format_number(value, fmt=".2f", suffix=""):
    if value is None:
        return "-"
    return f"{value:{fmt}}{suffix}"


def log_comparisons(comparisons):
    """Logs the comparisons of the two builds as a table."""
    rows = [
        (
            "measurement",
            "base",
            "new",
            "delta",
            "p-value",
            "cliff's delta",
            "compared",
            "result",
        )
    ]
    for comparison in comparisons:
        name = comparison["suite"]
        if comparison["subtest"]:
            name = f"{name} {comparison['subtest']}"

        if comparison["status"] == COMPARED:
            rows.append((
                name,
                _format_number(comparison["base_median"]),
                _format_number(comparison["new_median"]),
                _format_number(comparison["delta_percentage"], "+.2f", "%"),
                _format_number(comparison["pvalue"], ".4f"),
                _format_number(comparison["cliffs_delta"], "+.2f"),
                f"{comparison['new_count']} {comparison['compared']}",
                comparison["direction"],
            ))
        elif comparison["status"] == VALUE_ONLY:
            rows.append((
                name,
                _format_number(comparison["base_value"]),
                _format_number(comparison["new_value"]),
                _format_number(comparison["delta_percentage"], "+.2f", "%"),
                "-",
                "-",
                "-",
                "not tested (single value)",
            ))
        else:
            rows.append((
                name,
                "-",
                "-",
                "-",
                "-",
                "-",
                "-",
                f"skipped ({comparison['reason']})",
            ))

    widths = [max(len(row[i]) for row in rows) for i in range(len(rows[0]))]
    LOG.info(f"Comparison of the base and new builds (mozdetect {DETECTOR_NAME}):")
    for row in rows:
        LOG.info(
            "  ".join(
                cell.ljust(width) if i == 0 else cell.rjust(width)
                for i, (cell, width) in enumerate(zip(row, widths))
            )
        )

    LOG.info(
        "Detect summary: "
        + ", ".join(
            f"{count} {outcome}" for outcome, count in summarize(comparisons).items()
        )
    )


def compare_and_report(
    base_data,
    new_data,
    output_dir,
    base_build,
    new_build,
    browser_cycles=None,
    mode=None,
    min_regressions=None,
):
    """Compares the two builds of a detect mode run, and reports on the comparison.

    The comparison is logged, and written to a file in `output_dir`.

    :param dict base_data: The perfherder data of the base build.
    :param dict new_data: The perfherder data of the new build.
    :param str output_dir: The directory to write the comparison into.
    :param dict base_build: Information about the base build.
    :param dict new_build: Information about the new build.
    :param dict browser_cycles: The number of browser cycles that each suite ran.
    :param str mode: The detect mode that the builds were run with.
    :param dict min_regressions: How many measurements of a suite have to
        regress for the run to fail, for the suites that set it.

    :return dict: The measurements that regressed, for each of the suites that
        regressed enough for the run to fail.
    """
    comparisons = compare(base_data, new_data, browser_cycles=browser_cycles)
    log_comparisons(comparisons)
    if not any(comparison["status"] == COMPARED for comparison in comparisons):
        LOG.warning("None of the measurements of the two builds could be compared.")
    failures = find_failures(comparisons, min_regressions)

    output_path = os.path.join(output_dir, DETECT_COMPARISON_FILE)
    with open(output_path, "w") as f:
        json.dump(
            {
                "detector": DETECTOR_NAME,
                "mode": mode,
                "base": base_build,
                "new": new_build,
                "summary": summarize(comparisons),
                "failures": failures,
                "comparisons": comparisons,
            },
            f,
            indent=2,
        )
    LOG.info(f"The comparison of the builds can be found at: {output_path}")

    return failures
