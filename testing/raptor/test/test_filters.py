# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import math
import sys
from pathlib import Path

import mozunit
import pytest

# need this so raptor imports work both from /raptor and via mach
here = Path(__file__).absolute().parent

raptor_dir = str(here.parent / "raptor")
sys.path.insert(0, raptor_dir)

import filters
from filters import geometric_mean


@pytest.mark.parametrize(
    "series, expected",
    [
        ([100.0, 200.0, 400.0], 200.0),
        ([3, 12], 6.0),
        ([42.0], 42.0),
        ([5.0, 0.0, 7.0], 0.0),
        ([0, 0], 0.0),
    ],
)
def test_geometric_mean(series, expected):
    assert geometric_mean(series) == pytest.approx(expected)


@pytest.mark.parametrize("series", [[], [4.0, -1.0]])
def test_geometric_mean_is_nan_for_empty_or_negative_input(series):
    assert math.isnan(geometric_mean(series))


@pytest.mark.parametrize(
    "series, expected",
    [([1, 2, 3, 4], 2.5), ([7], 7.0), ([-2, 2], 0.0), ([0.5, 1.5, 4.0], 2.0)],
)
def test_mean(series, expected):
    """Check that mean returns the arithmetic mean."""
    assert filters.mean(series) == pytest.approx(expected)


def test_mean_empty_raises():
    """Check that mean raises on empty input, which its docstring disallows."""
    with pytest.raises(ZeroDivisionError):
        filters.mean([])


@pytest.mark.parametrize(
    "series, expected",
    [
        ([3, 1, 2], 2),
        ([4, 1, 3, 2], 2.5),
        ([7], 7),
        ([-5, 10], 2.5),
        ([1, 1, 100, 100, 100], 100),
    ],
)
def test_median(series, expected):
    """Check that median returns the middle value or the average of the two middle values."""
    assert filters.median(series) == expected


def test_median_does_not_mutate_input():
    """Check that median leaves the input list unsorted."""
    series = [3, 1, 2]
    filters.median(series)
    assert series == [3, 1, 2]


def test_median_empty_raises():
    """Check that median raises on empty input, which its docstring disallows."""
    with pytest.raises(IndexError):
        filters.median([])


@pytest.mark.parametrize(
    "series, number, expected",
    [
        ([1, 2, 3], 1, [2, 3]),
        ([1, 2, 3, 4], 2, [3, 4]),
        ([1], 1, [1]),
        ([1, 2], 2, [1, 2]),
        ([], 1, []),
        ([1, 2], 0, [1, 2]),
    ],
)
def test_ignore_first(series, number, expected):
    """Check that ignore_first drops the first values unless the series is too short."""
    assert filters.ignore_first(series, number) == expected


def test_ignore_first_default_number():
    """Check that ignore_first drops one value by default."""
    assert filters.ignore_first([9, 8, 7]) == [8, 7]


@pytest.mark.parametrize(
    "series, expected",
    [
        ([-1, 2, -3, 0, 4], [2, 0, 4]),
        ([-1, -2], []),
        ([], []),
        ([1.5, 2.5], [1.5, 2.5]),
    ],
)
def test_ignore_negative(series, expected):
    """Check that ignore_negative drops negative values without mutating the input."""
    original = list(series)
    assert filters.ignore_negative(series) == expected
    assert series == original


if __name__ == "__main__":
    mozunit.main()
