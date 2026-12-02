#!/bin/bash

set -euo pipefail

export COMM_BASE_REF="$COMM_HEAD_REF"
export COMM_BASE_REV="$COMM_HEAD_REV"

mkdir -p "$MOZ_UPLOAD_DIR"
try_config=$(mktemp)

cat > "$try_config" <<'EOF'
{
  "version": 2,
  "parameters": {
    "target_tasks_method": "nothing",
    "enable_always_target": false,
    "backstop": false,
    "android_perftest_backstop": false,
    "try_mode": null,
    "try_task_config": {}
  }
}
EOF

./mach taskgraph decision \
    --root=comm/taskcluster \
    --project=comm-central \
    --repository-type="$GECKO_REPOSITORY_TYPE" \
    --base-repository="$GECKO_BASE_REPOSITORY" \
    --head-repository="$GECKO_HEAD_REPOSITORY" \
    --head-ref="$GECKO_HEAD_REF" \
    --head-rev="$GECKO_HEAD_REV" \
    --pushlog-id=0 \
    --pushdate=0 \
    --owner=nobody@mozilla.org \
    --level=3 \
    --tasks-for=hg-push \
    --target-tasks-method=nothing \
    --allow-parameter-override \
    --try-task-config-file="$try_config"

if [[ "$(<"$MOZ_UPLOAD_DIR/task-graph.json")" != '{}' ]]; then
    echo "Thunderbird graph must be empty" >&2
    exit 1
fi
