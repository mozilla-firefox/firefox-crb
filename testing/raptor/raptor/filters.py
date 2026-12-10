# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

# originally taken from /testing/talos/talos/filter.py


"""
data filters:
takes a series of run data and applies statistical transforms to it
"""

import math
import statistics

# filters that return a scalar


def mean(series):
    """
    mean of data; needs at least one data point
    """
    return sum(series) / float(len(series))


def median(series):
    """
    median of data; needs at least one data point
    """
    series = sorted(series)
    if len(series) % 2:
        # odd
        # pylint --py3k W1619
        # must force to int to use as index.
        return series[int(len(series) / 2)]
    else:
        # even
        # pylint --py3k W1619
        middle = int(len(series) / 2)  # the higher of the middle 2, actually
        return 0.5 * (series[middle - 1] + series[middle])


def geometric_mean(series):
    """
    geometric_mean: http://en.wikipedia.org/wiki/Geometric_mean
    """
    # Same results as scipy's gmean: nan for empty or negative input, and 0
    # when any value is 0 (which statistics only accepts from Python 3.13).
    if len(series) == 0 or any(value < 0 for value in series):
        return math.nan
    if any(value == 0 for value in series):
        return 0.0
    return statistics.geometric_mean(series)


# filters that return a list


def ignore_first(series, number=1):
    """
    ignore first datapoint
    """
    if len(series) <= number:
        # don't modify short series
        return series
    return series[number:]


def ignore_negative(series):
    """
    ignore data points that have a negative value
    caution: if all data values are < 0, this will return an empty list
    """
    if len(series) <= 1:
        # don't modify short series
        return series
    series = series[:]  # do not mutate the original series
    return list(filter(lambda x: x >= 0, series))
