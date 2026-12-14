#!/bin/bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
#
# Triggers a Pine nightly on Pine's latest push.
#
# Usage: pine-trigger-nightly.sh <target> [<target> ...]
#   targets: nightly-desktop nightly-desktop-linux nightly-desktop-osx
#            nightly-desktop-win32 nightly-desktop-win64 nightly-desktop-win64-aarch64
#
# Opens a browser tab for a one-hour Taskcluster sign-in that can only trigger
# Pine's nightly hooks. Prints the task id of each cron task it starts.

set -euo pipefail

(( $# )) || { echo "usage: $0 <target> [<target> ...]" >&2; exit 2; }
export TASKCLUSTER_ROOT_URL=https://firefox-ci-tc.services.mozilla.com

tmp=$(mktemp -d)
chmod 700 "$tmp"
trap 'rm -rf "$tmp"' EXIT

echo "Signing in to Taskcluster (approve the browser tab)..."
taskcluster signin --name pine-nightly --expires 1h \
  --scope 'hooks:trigger-hook:project-releng/cron-task-projects-pine/*' > "$tmp/creds.env"
set -a; source "$tmp/creds.env"; set +a

for target in "$@"; do
  echo "Triggering ${target}..."
  echo '{}' | taskcluster api hooks triggerHook project-releng "cron-task-projects-pine/${target}" - |
    python3 -c 'import json,sys; s=json.load(sys.stdin)["status"]; print("  cron task:", s["taskId"], "->", "https://firefox-ci-tc.services.mozilla.com/tasks/" + s["taskId"])'
done
