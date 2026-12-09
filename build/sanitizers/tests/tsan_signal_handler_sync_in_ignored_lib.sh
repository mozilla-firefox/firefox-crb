#!/bin/bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this file,
# You can obtain one at http://mozilla.org/MPL/2.0/.

# Builds tsan_signal_handler_sync_in_ignored_lib.c with the TSan runtime of the
# clang in $CLANG (default: the clang fetched by the task) and fails if TSan
# reports a race. The same binary without the suppression file must be clean
# too.

set -eu

here=$(cd "$(dirname "$0")" && pwd)
clang=${CLANG:-$MOZ_FETCHES_DIR/clang/bin/clang}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

"$clang" -fPIC -shared \
  -o "$tmp/libtsan_signal_handler_sync_in_ignored_lib_helper.so" \
  "$here/tsan_signal_handler_sync_in_ignored_lib_helper.c"

"$clang" -fsanitize=thread -g \
  -o "$tmp/tsan_signal_handler_sync_in_ignored_lib" \
  "$here/tsan_signal_handler_sync_in_ignored_lib.c" -L"$tmp" \
  -ltsan_signal_handler_sync_in_ignored_lib_helper "-Wl,-rpath,$tmp"

status=0
run() {
  if TSAN_OPTIONS=$2 "$tmp/tsan_signal_handler_sync_in_ignored_lib" \
    > "$tmp/$1.log" 2>&1 \
    && ! grep -q "WARNING: ThreadSanitizer" "$tmp/$1.log"; then
    echo "TEST-PASS | tsan_signal_handler_sync_in_ignored_lib | $1"
  else
    echo "TEST-UNEXPECTED-FAIL | tsan_signal_handler_sync_in_ignored_lib | $1 failed"
    cat "$tmp/$1.log"
    status=1
  fi
}
run control ""
run test "suppressions=$here/tsan_signal_handler_sync_in_ignored_lib.supp"
exit $status
