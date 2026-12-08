#!/bin/bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this file,
# You can obtain one at http://mozilla.org/MPL/2.0/.

# Builds tsan_signal_ignored_lib.c with the TSan runtime of the clang in
# $CLANG (default: the clang fetched by the task) and fails if TSan reports a
# race. A second build of the same code, with the library call replaced by
# calls from instrumented code, must be clean too.

set -eu

here=$(cd "$(dirname "$0")" && pwd)
clang=${CLANG:-$MOZ_FETCHES_DIR/clang/bin/clang}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

"$clang" -fPIC -shared -o "$tmp/libtsan_signal_ignored_lib_helper.so" \
  "$here/tsan_signal_ignored_lib_helper.c"

status=0
for variant in control test; do
  flags=
  if [ "$variant" = control ]; then
    flags=-DCONTROL
  fi
  "$clang" -fsanitize=thread -g $flags -o "$tmp/$variant" \
    "$here/tsan_signal_ignored_lib.c" -L"$tmp" \
    -ltsan_signal_ignored_lib_helper "-Wl,-rpath,$tmp"
  if ! TSAN_OPTIONS="suppressions=$here/tsan_signal_ignored_lib.supp" \
    "$tmp/$variant" > "$tmp/$variant.log" 2>&1 \
    || grep -q "WARNING: ThreadSanitizer" "$tmp/$variant.log"; then
    echo "TEST-UNEXPECTED-FAIL | tsan_signal_ignored_lib | $variant reported a race"
    cat "$tmp/$variant.log"
    status=1
  else
    echo "TEST-PASS | tsan_signal_ignored_lib | $variant"
  fi
done
exit $status
