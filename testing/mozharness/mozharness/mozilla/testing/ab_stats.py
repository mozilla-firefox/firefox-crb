# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Compare the results of an interleaved AB task.

An interleaved AB task (see ``raptor_ab.py``) runs the base and new builds in
several alternating rounds on one machine. Each round writes a Perfherder
results file. This module reads those files and, for every metric, compares
the base replicates with the new replicates:

- the medians and their difference in percent,
- a two-sided Mann-Whitney U p-value,
- a bootstrap 95% confidence interval of the difference of medians,
- a paired view: round k of base against round k of new. Rounds that run
  next to each other share the machine's state at that time (temperature,
  background load, cache state), so the paired differences cancel drift that
  the pooled numbers cannot.

It uses only the standard library, because it runs in the mozharness
virtualenv.
"""

import json
import math
import random
import statistics

BOOTSTRAP_SAMPLES = 2000
CONFIDENCE = 0.95


def load_results(path):
    """Return {metric: {"replicates", "lower_is_better", "unit"}} for a file.

    A metric is "suite" for suite values and "suite/subtest" for subtests.
    Suites usually have a summary value and no replicates, so the summary
    value counts as that round's one replicate.
    """
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)

    metrics = {}
    for suite in data.get("suites", []):
        suite_name = suite["name"]
        suite_lower = suite.get("lowerIsBetter", True)
        if "value" in suite:
            metrics[suite_name] = {
                "replicates": list(suite.get("replicates") or [suite["value"]]),
                "lower_is_better": suite_lower,
                "unit": suite.get("unit", ""),
            }
        for subtest in suite.get("subtests", []):
            replicates = subtest.get("replicates")
            if not replicates and "value" in subtest:
                replicates = [subtest["value"]]
            if not replicates:
                continue
            metrics[f"{suite_name}/{subtest['name']}"] = {
                "replicates": list(replicates),
                "lower_is_better": subtest.get("lowerIsBetter", suite_lower),
                "unit": subtest.get("unit", suite.get("unit", "")),
            }
    return metrics


def percent_change(base, new):
    if base == 0:
        return None
    return (new - base) / abs(base) * 100.0


def mann_whitney_u(a, b):
    """Two-sided Mann-Whitney U test with the normal approximation.

    Returns (U statistic of a, p-value). With tied values it uses the tie
    correction. The approximation is fair from about 8 values per side, and
    interleaved AB tasks collect far more than that.
    """
    n1, n2 = len(a), len(b)
    if n1 == 0 or n2 == 0:
        return None, None

    combined = sorted([(value, 0) for value in a] + [(value, 1) for value in b])
    ranks = [0.0] * len(combined)
    tie_term = 0.0
    i = 0
    while i < len(combined):
        j = i
        while j + 1 < len(combined) and combined[j + 1][0] == combined[i][0]:
            j += 1
        average_rank = (i + j) / 2.0 + 1.0
        for k in range(i, j + 1):
            ranks[k] = average_rank
        ties = j - i + 1
        tie_term += ties**3 - ties
        i = j + 1

    rank_sum_a = sum(rank for rank, (_, side) in zip(ranks, combined) if side == 0)
    u_a = rank_sum_a - n1 * (n1 + 1) / 2.0

    n = n1 + n2
    mean_u = n1 * n2 / 2.0
    variance = n1 * n2 / 12.0 * ((n + 1) - tie_term / (n * (n - 1)))
    if variance <= 0:
        # Every value is the same.
        return u_a, 1.0
    z = (abs(u_a - mean_u) - 0.5) / math.sqrt(variance)
    p_value = math.erfc(max(z, 0.0) / math.sqrt(2.0))
    return u_a, min(1.0, p_value)


def bootstrap_median_change(base, new, samples=BOOTSTRAP_SAMPLES, seed=0):
    """Confidence interval of the change of medians, in percent.

    The seed is fixed so that the same results always give the same interval.
    """
    rng = random.Random(seed)
    changes = []
    for _ in range(samples):
        base_median = statistics.median(rng.choices(base, k=len(base)))
        new_median = statistics.median(rng.choices(new, k=len(new)))
        change = percent_change(base_median, new_median)
        if change is not None:
            changes.append(change)
    if not changes:
        return None, None
    changes.sort()
    tail = (1.0 - CONFIDENCE) / 2.0
    low = changes[int(tail * (len(changes) - 1))]
    high = changes[int((1.0 - tail) * (len(changes) - 1))]
    return low, high


def verdict(low, high, lower_is_better):
    """'better', 'worse' or 'no change', from the confidence interval."""
    if low is None or high is None or low <= 0.0 <= high:
        return "no change"
    increased = low > 0.0
    if increased == lower_is_better:
        return "worse"
    return "better"


def compare(rounds):
    """Compare base and new.

    ``rounds`` is the schedule in run order: a list of (side, metrics) pairs,
    where metrics is what ``load_results`` returns for that round.
    """
    by_side = {"base": [], "new": []}
    for side, metrics in rounds:
        by_side[side].append(metrics)

    names = sorted(
        set().union(*by_side["base"]) & set().union(*by_side["new"])
        if by_side["base"] and by_side["new"]
        else set()
    )

    results = {}
    for name in names:
        base_rounds = [m[name]["replicates"] for m in by_side["base"] if name in m]
        new_rounds = [m[name]["replicates"] for m in by_side["new"] if name in m]
        base = [value for replicates in base_rounds for value in replicates]
        new = [value for replicates in new_rounds for value in replicates]
        info = next(m[name] for m in by_side["base"] + by_side["new"] if name in m)
        lower_is_better = info["lower_is_better"]

        base_median = statistics.median(base)
        new_median = statistics.median(new)
        _, p_value = mann_whitney_u(base, new)
        low, high = bootstrap_median_change(base, new)

        # Round k of base against round k of new. The schedule alternates, so
        # these two ran next to each other.
        paired = [
            percent_change(statistics.median(b), statistics.median(n))
            for b, n in zip(base_rounds, new_rounds)
        ]
        paired = [change for change in paired if change is not None]
        if lower_is_better:
            new_better_rounds = sum(1 for change in paired if change < 0)
        else:
            new_better_rounds = sum(1 for change in paired if change > 0)

        results[name] = {
            "unit": info["unit"],
            "lower_is_better": lower_is_better,
            "base": {
                "median": base_median,
                "replicates": len(base),
                "rounds": len(base_rounds),
            },
            "new": {
                "median": new_median,
                "replicates": len(new),
                "rounds": len(new_rounds),
            },
            "change_percent": percent_change(base_median, new_median),
            "confidence_interval_percent": [low, high],
            "mann_whitney_p": p_value,
            "paired_rounds": {
                "change_percent": paired,
                "median_change_percent": (
                    statistics.median(paired) if paired else None
                ),
                "new_better": new_better_rounds,
                "pairs": len(paired),
            },
            "verdict": verdict(low, high, lower_is_better),
        }
    return results


def _fmt(value, spec="+.2f"):
    return "n/a" if value is None else format(value, spec)


def summary_lines(results):
    """A short, human-readable table for the task log."""
    lines = []
    for name, result in results.items():
        low, high = result["confidence_interval_percent"]
        paired = result["paired_rounds"]
        lines.append(
            f"{result['verdict']:>9}  {name}: "
            f"{_fmt(result['change_percent'])}% "
            f"[{_fmt(low)}%, {_fmt(high)}%] "
            f"p={_fmt(result['mann_whitney_p'], '.3g')} "
            f"paired {paired['new_better']}/{paired['pairs']} rounds better "
            f"(base {result['base']['median']:.4g}, "
            f"new {result['new']['median']:.4g} {result['unit']})"
        )
    return lines
