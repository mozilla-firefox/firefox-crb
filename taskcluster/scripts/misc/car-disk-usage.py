# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import json
import os
import shutil
import sys
from pathlib import Path

samples_path, upload = map(Path, sys.argv[1:])
assert samples_path.stat().st_dev == os.stat(".").st_dev == upload.stat().st_dev
samples = [int(value) for value in samples_path.read_text().split("\n")[:-1]]
samples.append(shutil.disk_usage(".").free)
peak = samples[0] - min(samples)
budget = 120 * 2**30
report = {
    "starting_free_bytes": samples[0],
    "minimum_free_bytes": min(samples),
    "peak_used_bytes": peak,
    "budget_bytes": budget,
    "headroom_bytes": budget - peak,
    "samples": len(samples),
}
(upload / "car-disk-usage.json").write_text(json.dumps(report, indent=2) + "\n")
print(json.dumps(report))
