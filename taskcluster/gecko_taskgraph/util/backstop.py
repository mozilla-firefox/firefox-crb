# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.


from taskcluster.exceptions import TaskclusterRestFailure
from taskgraph.util.taskcluster import find_task_id, get_artifact, state_task

from gecko_taskgraph.util.attributes import INTEGRATION_PROJECTS, TRY_PROJECTS

BACKSTOP_PUSH_INTERVAL = 20
BACKSTOP_TIME_INTERVAL = 60 * 4  # minutes
ANDROID_PERFTEST_BACKSTOP_INDEX = (
    "{trust-domain}.v2.{project}.latest.taskgraph.android_backstop"
)
BACKSTOP_INDEX = "{trust-domain}.v2.{project}.latest.taskgraph.backstop"
EXPANDED_PUSH_INTERVAL = BACKSTOP_PUSH_INTERVAL // 2
EXPANDED_INDEX = "{trust-domain}.v2.{project}.latest.taskgraph.expanded"

STRATEGY_TO_INDEX_MAP = {
    "android_perftest_backstop": ANDROID_PERFTEST_BACKSTOP_INDEX,
    "backstop": BACKSTOP_INDEX,
}


def _last_indexed_pushlog_id(index, pushlog_id):
    """Returns the pushlog ID of the decision task indexed at `index`, or None
    if there is none or it failed. A decision task that is still running is
    assumed to be for the push `pushlog_id`."""
    try:
        task_id = find_task_id(index)
    except TaskclusterRestFailure:
        return None

    if state_task(task_id) in ("failed", "exception"):
        return None

    try:
        return int(get_artifact(task_id, "public/parameters.yml")["pushlog_id"])
    except TaskclusterRestFailure as e:
        if e.status_code == 404:
            return pushlog_id
        raise


def get_expanded_pushes(
    params,
    push_interval=EXPANDED_PUSH_INTERVAL,
    trust_domain="gecko",
    integration_projects=INTEGRATION_PROJECTS,
):
    """Determines whether the given parameters represent an "expanded" push, a
    push that isn't a backstop push, made once `push_interval` pushes have
    passed since the last backstop or expanded push.

    Returns:
        int: The number of pushes since the last backstop or expanded push,
             which the expanded push covers, or 0 if it isn't an expanded push.
    """
    if (
        params["backstop"]
        or params.get("dontbuild")
        or params["repository_type"] == "git"
        or params["project"] not in integration_projects
    ):
        return 0

    pushlog_id = int(params["pushlog_id"])
    subs = {"trust-domain": trust_domain, "project": params["project"]}
    last_ids = [
        _last_indexed_pushlog_id(index.format(**subs), pushlog_id)
        for index in (BACKSTOP_INDEX, EXPANDED_INDEX)
    ]
    last_ids = [last_id for last_id in last_ids if last_id is not None]
    if not last_ids:
        return 0

    pushes = pushlog_id - max(last_ids)
    if pushes < push_interval:
        return 0
    return min(pushes, BACKSTOP_PUSH_INTERVAL)


def is_backstop(
    params,
    push_interval=BACKSTOP_PUSH_INTERVAL,
    time_interval=BACKSTOP_TIME_INTERVAL,
    trust_domain="gecko",
    integration_projects=INTEGRATION_PROJECTS,
    backstop_strategy="backstop",
):
    """Determines whether the given parameters represent a backstop push.

    Args:
        push_interval (int): Number of pushes
        time_interval (int): Minutes between forced schedules.
                             Use 0 to disable.
        trust_domain (str): "gecko" for Firefox, "comm" for Thunderbird
        integration_projects (set): project that uses backstop optimization
    Returns:
        bool: True if this is a backstop, otherwise False.
    """
    # In case this is being faked on try.
    if params.get(backstop_strategy, False):
        return True

    # Backstops not used / supported on Github yet.
    if params["repository_type"] == "git":
        return False

    project = params["project"]
    if project in TRY_PROJECTS:
        return False
    if project not in integration_projects:
        return True

    if params.get("dontbuild"):
        return False

    # Find the last backstop to compute push and time intervals.
    subs = {"trust-domain": trust_domain, "project": project}
    index = STRATEGY_TO_INDEX_MAP[backstop_strategy].format(**subs)

    try:
        last_backstop_id = find_task_id(index)
    except TaskclusterRestFailure:
        # Index wasn't found, implying there hasn't been a backstop push yet.
        return True

    if state_task(last_backstop_id) in ("failed", "exception"):
        # If the last backstop failed its decision task, make this a backstop.
        return True

    try:
        last_params = get_artifact(last_backstop_id, "public/parameters.yml")
    except TaskclusterRestFailure as e:
        # If the last backstop decision task exists in the index, but
        # parameters.yml isn't available yet, it means the decision task is
        # still running. If that's the case, we can be pretty sure the time
        # component will not cause a backstop, so just return False.
        if e.status_code == 404:
            return False
        raise

    # On every Nth push, want to run all tasks.
    if int(params["pushlog_id"]) - int(last_params["pushlog_id"]) >= push_interval:
        return True

    if time_interval <= 0:
        return False

    # We also want to ensure we run all tasks at least once per N minutes.
    if (params["pushdate"] - last_params["pushdate"]) / 60 >= time_interval:
        return True

    return False
