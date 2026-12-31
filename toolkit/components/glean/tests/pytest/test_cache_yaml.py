# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import subprocess
import sys
from os import path

import mozunit

FOG_ROOT_PATH = path.abspath(
    path.join(path.dirname(__file__), path.pardir, path.pardir)
)
CACHE_YAML = path.join(
    FOG_ROOT_PATH, "build_scripts", "glean_parser_ext", "cache_yaml.py"
)


def test_cache_does_not_depend_on_hash_seed(tmp_path):
    metrics = path.join(path.dirname(__file__), "metrics_test.yaml")
    caches = []
    for seed in ("1", "2", "3"):
        cache = tmp_path / f"metrics_{seed}.cached"
        subprocess.check_call(
            [sys.executable, CACHE_YAML, str(cache), metrics, "1.0"],
            env={
                **os.environ,
                "PYTHONHASHSEED": seed,
                "PYTHONPATH": os.pathsep.join(sys.path),
            },
        )
        caches.append(cache.read_bytes())
    assert caches[1:] == caches[:1] * 2


if __name__ == "__main__":
    mozunit.main()
