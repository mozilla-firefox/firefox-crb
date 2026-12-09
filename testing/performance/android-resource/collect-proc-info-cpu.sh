#!/bin/bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
source "$1"/common.sh

TEST_TIME=$2

while true; do
    if [ -f "$TESTING_DIR"/test_start.signal ]; then
        break
    fi
done

get_cpu_info(){
    # name: process name
    # cpu: processor being used
    # c: total %CPU used since start
    # time+: CPU time consumed
    # %cpu: percentage of CPU time used
    adb shell ps -p "$1" -o name=,cpu=,c=,time+=,%cpu= >> "$2"
}

collect_cpu_at() {
    local pids
    pids=$(get_process_ids "$BROWSER_BINARY" | tr -d '\r' | paste -sd, -)
    if [ -z "$pids" ]; then
        return
    fi
    echo "Collecting cpu info at $1s for $pids"
    get_cpu_info "$pids" "$TESTING_DIR"/cpu_info_"$2".txt
}

collect_resources_at() {
    sleep "$1"
    collect_cpu_at "$1" "$2"
}

collect_resources_info() {
    collect_resources_at 0 "01" &
    collect_resources_at $((TEST_TIME/10)) "02" &
    collect_resources_at $((TEST_TIME/2)) "03" &
    collect_resources_at "$TEST_TIME" "04"
}

print_info "$1" & print_info_pid=$!
collect_resources_info
kill "$print_info_pid"
