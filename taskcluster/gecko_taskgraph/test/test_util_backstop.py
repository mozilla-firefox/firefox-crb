# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.


from datetime import datetime
from textwrap import dedent
from time import mktime

import pytest
from mozunit import main
from taskgraph.util.taskcluster import get_artifact_url, get_index_url, get_task_url

from gecko_taskgraph.util.backstop import (
    BACKSTOP_INDEX,
    BACKSTOP_PUSH_INTERVAL,
    BACKSTOP_TIME_INTERVAL,
    EXPANDED_INDEX,
    get_expanded_pushes,
    is_backstop,
)

LAST_BACKSTOP_PUSHID = 1
LAST_BACKSTOP_PUSHDATE = mktime(datetime.now().timetuple())
ARTIFACT_REDIRECT_URL = "https://taskcluster.example.com/redirect/parameters.yml"
DEFAULT_RESPONSES = {
    "index": {
        "status": 200,
        "json": {"taskId": LAST_BACKSTOP_PUSHID},
    },
    "artifact": {
        "status": 303,
        "json": {"url": ARTIFACT_REDIRECT_URL},
    },
    "artifact_content": {
        "status": 200,
        "body": dedent(
            f"""
            pushdate: {LAST_BACKSTOP_PUSHDATE}
            pushlog_id: "{LAST_BACKSTOP_PUSHID}"
        """
        ),
    },
    "status": {
        "status": 200,
        "json": {"status": {"state": "complete"}},
    },
}


@pytest.fixture
def params():
    return {
        "branch": "integration/autoland",
        "head_repository": "https://hg.mozilla.org/integration/autoland",
        "head_rev": "abcdef",
        "project": "autoland",
        "pushdate": LAST_BACKSTOP_PUSHDATE + 1,
        "pushlog_id": f"{LAST_BACKSTOP_PUSHID + 1}",
        "repository_type": "hg",
        "target_tasks_method": "default",
    }


@pytest.mark.parametrize(
    "response_args,extra_params,expected",
    (
        pytest.param(
            {
                "index": {"status": 404},
            },
            {"pushlog_id": "1"},
            True,
            id="no previous backstop",
        ),
        pytest.param(
            {
                "index": DEFAULT_RESPONSES["index"],
                "status": DEFAULT_RESPONSES["status"],
                "artifact": {"status": 404},
            },
            {"pushlog_id": 1},
            False,
            id="previous backstop not finished",
        ),
        pytest.param(
            DEFAULT_RESPONSES,
            {
                "pushlog_id": f"{LAST_BACKSTOP_PUSHID + BACKSTOP_PUSH_INTERVAL - 1}",
                "pushdate": LAST_BACKSTOP_PUSHDATE + (BACKSTOP_TIME_INTERVAL * 60) - 1,
            },
            False,
            id="not a backstop",
        ),
        pytest.param(
            {},
            {
                "dontbuild": True,
            },
            False,
            id="dontbuild",
        ),
        pytest.param(
            DEFAULT_RESPONSES,
            {
                "pushlog_id": f"{LAST_BACKSTOP_PUSHID + BACKSTOP_PUSH_INTERVAL}",
            },
            True,
            id="interval",
        ),
        pytest.param(
            DEFAULT_RESPONSES,
            {
                "pushlog_id": f"{LAST_BACKSTOP_PUSHID + BACKSTOP_PUSH_INTERVAL + 1}",
            },
            True,
            id="greater than interval",
        ),
        pytest.param(
            DEFAULT_RESPONSES,
            {
                "pushdate": LAST_BACKSTOP_PUSHDATE + (BACKSTOP_TIME_INTERVAL * 60),
            },
            True,
            id="time elapsed",
        ),
        pytest.param(
            {},
            {
                "project": "try",
                "pushlog_id": f"{BACKSTOP_PUSH_INTERVAL}",
            },
            False,
            id="try not a backstop",
        ),
        pytest.param(
            {},
            {
                "project": "mozilla-central",
            },
            True,
            id="release branches always a backstop",
        ),
        pytest.param(
            {
                "index": DEFAULT_RESPONSES["index"],
                "status": {
                    "status": 200,
                    "json": {"status": {"state": "failed"}},
                },
            },
            {},
            True,
            id="last backstop failed",
        ),
        pytest.param(
            {},
            {
                "repository_type": "git",
            },
            False,
            id="git",
        ),
    ),
)
def test_is_backstop(
    monkeypatch,
    responses,
    params,
    response_args,
    extra_params,
    expected,
):
    root_url = "https://taskcluster.example.com"
    monkeypatch.delenv("TASKCLUSTER_PROXY_URL", raising=False)
    monkeypatch.setenv("TASKCLUSTER_ROOT_URL", root_url)

    urls = {
        "index": get_index_url(
            BACKSTOP_INDEX.format(**{
                "trust-domain": "gecko",
                "project": params["project"],
            })
        ),
        "artifact": get_artifact_url(LAST_BACKSTOP_PUSHID, "public%2Fparameters.yml"),
        "artifact_content": ARTIFACT_REDIRECT_URL,
        "status": get_task_url(LAST_BACKSTOP_PUSHID) + "/status",
    }

    for key in ("index", "status", "artifact", "artifact_content"):
        if key in response_args:
            responses.add(responses.GET, urls[key], **response_args[key])

    params.update(extra_params)
    assert is_backstop(params) is expected


LAST_EXPANDED_TASK_ID = "expanded"


def add_last_push_responses(responses, index, task_id, last, state="completed"):
    index_url = get_index_url(
        index.format(**{"trust-domain": "gecko", "project": "autoland"})
    )
    if last is None:
        responses.add(responses.GET, index_url, status=404)
        return
    responses.add(responses.GET, index_url, json={"taskId": task_id})
    responses.add(
        responses.GET,
        get_task_url(task_id) + "/status",
        json={"status": {"state": state}},
    )
    if state == "failed":
        return
    artifact_url = get_artifact_url(task_id, "public%2Fparameters.yml")
    if last == "running":
        responses.add(responses.GET, artifact_url, status=404)
        return
    content_url = f"https://taskcluster.example.com/redirect/{task_id}.yml"
    responses.add(responses.GET, artifact_url, status=303, json={"url": content_url})
    responses.add(responses.GET, content_url, body=f'pushlog_id: "{last}"')


@pytest.mark.parametrize(
    "pushlog_id,last_backstop,last_expanded,expanded_state,extra_params,expected",
    (
        pytest.param(110, 100, None, "completed", {}, 10, id="expanded"),
        pytest.param(109, 100, None, "completed", {}, 0, id="too soon"),
        pytest.param(112, 100, None, "completed", {}, 12, id="after dontbuild"),
        pytest.param(115, 100, 110, "completed", {}, 0, id="after expanded"),
        pytest.param(120, 100, 110, "completed", {}, 10, id="second expanded"),
        pytest.param(114, 104, 100, "completed", {}, 10, id="after time backstop"),
        pytest.param(110, 100, 105, "failed", {}, 10, id="last expanded failed"),
        pytest.param(110, 100, "running", "running", {}, 0, id="expanded running"),
        pytest.param(140, 100, None, "completed", {}, 20, id="capped"),
        pytest.param(
            110, 100, None, "completed", {"dontbuild": True}, 0, id="dontbuild"
        ),
        pytest.param(110, 100, None, "completed", {"backstop": True}, 0, id="backstop"),
        pytest.param(110, 100, None, "completed", {"project": "try"}, 0, id="try"),
        pytest.param(
            110, 100, None, "completed", {"repository_type": "git"}, 0, id="git"
        ),
    ),
)
def test_get_expanded_pushes(
    monkeypatch,
    responses,
    params,
    pushlog_id,
    last_backstop,
    last_expanded,
    expanded_state,
    extra_params,
    expected,
):
    monkeypatch.delenv("TASKCLUSTER_PROXY_URL", raising=False)
    monkeypatch.setenv("TASKCLUSTER_ROOT_URL", "https://taskcluster.example.com")
    if not extra_params:
        add_last_push_responses(
            responses, BACKSTOP_INDEX, str(LAST_BACKSTOP_PUSHID), last_backstop
        )
        add_last_push_responses(
            responses,
            EXPANDED_INDEX,
            LAST_EXPANDED_TASK_ID,
            last_expanded,
            expanded_state,
        )

    params.update({"backstop": False, "pushlog_id": str(pushlog_id), **extra_params})
    assert get_expanded_pushes(params) == expected


if __name__ == "__main__":
    main()
