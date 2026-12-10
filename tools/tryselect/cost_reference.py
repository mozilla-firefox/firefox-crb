# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Paths for the public Firefox CI Try cost reference."""

import gzip
import json
import os
import re

# Switch the default to Taskcluster once it has 28 days of daily artifacts,
# covering the full Try task retention window.
DEFAULT_BACKEND = "azure"
INDEX_ROOT = "https://firefox-ci-tc.services.mozilla.com/api/index/v1/task"
PROJECT = "gecko.v2.mozilla-central"
JOB = "source.try-cost-reference"
BUNDLE = "estimate-reference.json.gz"
SPOT = "spot.json"
LAUNCHES = "launch-configs.json.gz"
HARDWARE = "hardware-costs.json"


def uses_taskcluster():
    return os.environ.get("MACH_TRY_COST_REFERENCE", DEFAULT_BACKEND) == "taskcluster"


def artifact_url(filename, day=None, *, index=None):
    if index is None:
        suffix = f"pushdate.{day:%Y.%m.%d}.latest" if day else "latest"
        index = f"{PROJECT}.{suffix}.{JOB}"
    return f"{INDEX_ROOT}/{index}/artifacts/public/{filename}"


def mach_artifact_url(filename, day=None):
    index = os.environ.get("MACH_TRY_COST_TASKCLUSTER_INDEX")
    if index and not re.fullmatch(
        r"gecko\.v2\.try\.revision\.[a-f0-9]{40}\.source\.try-cost-reference", index
    ):
        raise ValueError("Expected a Try revision index for source.try-cost-reference")
    return artifact_url(filename, day, index=index)


def decode_json(raw, **kwargs):
    # The index may return compressed artifact bytes or already decoded JSON.
    while raw.startswith(b"\x1f\x8b"):
        try:
            raw = gzip.decompress(raw)
        except (OSError, EOFError) as exc:
            raise ValueError("Invalid compressed cost reference") from exc
    return json.loads(raw, **kwargs)
