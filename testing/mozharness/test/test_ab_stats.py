import json

import pytest
from mozharness.mozilla.testing import ab_stats
from mozunit import main


def write_results(path, suite_value, replicates, lower_is_better=True):
    path.write_text(
        json.dumps({
            "framework": {"name": "browsertime"},
            "suites": [
                {
                    "name": "speedometer3",
                    "value": suite_value,
                    "lowerIsBetter": False,
                    "unit": "score",
                    "subtests": [
                        {
                            "name": "TodoMVC",
                            "value": sum(replicates) / len(replicates),
                            "replicates": replicates,
                            "lowerIsBetter": lower_is_better,
                            "unit": "ms",
                        },
                        {"name": "no-data", "unit": "ms"},
                    ],
                }
            ],
        })
    )
    return path


def test_load_results(tmp_path):
    metrics = ab_stats.load_results(
        write_results(tmp_path / "r.json", 20.0, [1.0, 2.0, 3.0])
    )
    assert metrics == {
        "speedometer3": {
            "replicates": [20.0],
            "lower_is_better": False,
            "unit": "score",
        },
        "speedometer3/TodoMVC": {
            "replicates": [1.0, 2.0, 3.0],
            "lower_is_better": True,
            "unit": "ms",
        },
    }


def test_mann_whitney_u():
    # Completely separated samples of 10: U = 0 and p is about 0.0002
    # (scipy.stats.mannwhitneyu with method="asymptotic" gives 0.000182).
    u, p = ab_stats.mann_whitney_u(list(range(10)), list(range(10, 20)))
    assert u == 0
    assert p == pytest.approx(0.000182, abs=2e-5)

    # The same sample on both sides: no evidence of a difference.
    u, p = ab_stats.mann_whitney_u([1, 2, 3, 4], [1, 2, 3, 4])
    assert p == pytest.approx(1.0)

    # Every value tied.
    assert ab_stats.mann_whitney_u([5, 5], [5, 5]) == (2.0, 1.0)
    assert ab_stats.mann_whitney_u([], [1]) == (None, None)


def test_bootstrap_is_deterministic():
    base = [100, 101, 99, 100, 102, 98]
    new = [110, 111, 109, 110, 112, 108]
    first = ab_stats.bootstrap_median_change(base, new)
    assert first == ab_stats.bootstrap_median_change(base, new)
    low, high = first
    assert 7 < low <= 10 <= high < 13


@pytest.mark.parametrize(
    "low,high,lower_is_better,expected",
    [
        (-1.0, 1.0, True, "no change"),
        (2.0, 5.0, True, "worse"),
        (2.0, 5.0, False, "better"),
        (-5.0, -2.0, True, "better"),
        (None, None, True, "no change"),
    ],
)
def test_verdict(low, high, lower_is_better, expected):
    assert ab_stats.verdict(low, high, lower_is_better) == expected


def test_compare_pairs_rounds():
    def metrics(values):
        return {"t": {"replicates": values, "lower_is_better": True, "unit": "ms"}}

    # New is 10% slower in every round, while the machine drifts by much
    # more than that between rounds. The paired view sees every round
    # regress.
    rounds = [
        ("base", metrics([100, 101, 99])),
        ("new", metrics([110, 111, 109])),
        ("new", metrics([165, 166, 164])),
        ("base", metrics([150, 151, 149])),
        ("base", metrics([120, 121, 119])),
        ("new", metrics([132, 133, 131])),
    ]
    result = ab_stats.compare(rounds)["t"]
    assert result["base"] == {"median": 120.0, "replicates": 9, "rounds": 3}
    assert result["new"]["rounds"] == 3
    paired = result["paired_rounds"]
    assert paired["pairs"] == 3
    assert paired["new_better"] == 0
    assert paired["change_percent"] == pytest.approx([10.0, 10.0, 10.0])
    assert ab_stats.summary_lines({"t": result})[0].endswith("ms)")


def test_compare_needs_both_sides():
    only_base = [("base", {"t": {"replicates": [1], "lower_is_better": True}})]
    assert ab_stats.compare(only_base) == {}


if __name__ == "__main__":
    main()
