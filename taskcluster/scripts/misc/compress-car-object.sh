#!/bin/bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
set -euo pipefail

compressor="$1"
shift
"$@"
while (( $# > 1 )); do
  if [[ "$1" == -o ]]; then
    output="$2"
    if [[ "$output" == *.o && -f "$output" ]] && (( $(stat -f %z "$output") >= 32768 )); then
      RAYON_NUM_THREADS=1 "$compressor" compress --verify --quiet -- "$output"
    fi
    break
  fi
  shift
done
