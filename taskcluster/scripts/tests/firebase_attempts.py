# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import json
import subprocess
import time
from collections import defaultdict
from http.client import HTTPException
from pathlib import PurePosixPath
from urllib.parse import parse_qs, quote, unquote, urlencode, urlsplit
from urllib.request import Request, urlopen

ARTIFACT_NAME = "FirebaseAttempts.json"
STEP_SCOPE = ("projectId", "historyId", "executionId")


def load_matrices(results):
    path = results / "matrix_ids.json"
    matrices = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(matrices, dict) or any(
        not isinstance(matrix, dict) for matrix in matrices.values()
    ):
        raise ValueError("Expected a map of Firebase matrices in matrix_ids.json")
    return [
        dict(matrix, matrixId=matrix.get("matrixId") or key)
        for key, matrix in matrices.items()
    ]


def list_steps(scope, token, deadline):
    project, history, execution = (quote(part, safe="") for part in scope)
    base = (
        "https://toolresults.googleapis.com/toolresults/v1beta3"
        f"/projects/{project}/histories/{history}/executions/{execution}/steps"
    )
    params = {"pageSize": 100}
    while True:
        timeout = min(deadline - time.monotonic(), 15)
        if timeout <= 0:
            raise TimeoutError("Firebase attempt collection exceeded its time budget")
        request = Request(
            base + "?" + urlencode(params),
            headers={"Authorization": f"Bearer {token}"},
        )
        with urlopen(request, timeout=timeout) as response:
            page = json.load(response)
        yield from page.get("steps", [])
        next_page = page.get("nextPageToken")
        if not next_page:
            return
        params["pageToken"] = next_page


def fetch_steps(scopes, warnings):
    if not scopes:
        return {}
    deadline = time.monotonic() + 60
    try:
        token = subprocess.check_output(
            ["gcloud", "auth", "print-access-token", "--quiet"],
            text=True,
            stderr=subprocess.DEVNULL,
            timeout=15,
        ).strip()
        if not token:
            raise ValueError("empty access token")
    except (OSError, ValueError, subprocess.SubprocessError):
        warnings.append("Could not authenticate to Firebase Tool Results")
        return {}

    steps = {}
    for scope in sorted(scopes):
        steps[scope] = {}
        try:
            for step in list_steps(scope, token, deadline):
                steps[scope][step["stepId"]] = step
        except (OSError, ValueError, KeyError, HTTPException) as error:
            warnings.append(
                f"Could not read all Tool Results steps for {'/'.join(scope)}: {error}"
            )
    return steps


def step_evidence(step, root):
    execution = step.get("testExecutionStep", {})
    tool = execution.get("toolExecution", {})
    files = [
        *tool.get("toolLogs", []),
        *(
            entry["output"]
            for entry in tool.get("toolOutputs", [])
            if "output" in entry
        ),
        *execution.get("testSuiteOverviews", []),
    ]
    if not root:
        return []
    prefix = root.removeprefix("gs://").rstrip("/") + "/"
    links = {}
    for file in files:
        uri = file.get("fileUri") or file.get("xmlSource", {}).get("fileUri", "")
        generation = ""
        if uri.startswith("gs://"):
            path = uri.removeprefix("gs://")
            object_path, _, suffix = path.rpartition("#")
            if suffix.isascii() and suffix.isdecimal() and object_path:
                path, generation = object_path, suffix
        else:
            parsed = urlsplit(uri)
            if (
                parsed.scheme not in {"http", "https"}
                or parsed.netloc != "storage.googleapis.com"
            ):
                continue
            path = unquote(parsed.path.removeprefix("/"))
            generation = parse_qs(parsed.query).get("generation", [""])[0]
        if not path.startswith(prefix) or {"..", "."}.intersection(path.split("/")):
            continue
        name = PurePosixPath(path).name
        if name in {"logcat", "logcat.txt"} or name.endswith(".xml"):
            url = "https://storage.cloud.google.com/" + quote(path, safe="/")
            if generation:
                url += "?" + urlencode({"generation": generation})
            links[url] = {
                "kind": "junit" if name.endswith(".xml") else "logcat",
                "url": url,
            }
    return sorted(
        links.values(), key=lambda link: (link["kind"] != "logcat", link["url"])
    )


def execution_attempts(matrix, original, executions, steps, step_groups):
    # The primary step's overall outcome can be a rollup, so use each attempt's
    # individual outcome when Firebase supplies it.
    primary = steps.get(original, {}).get("multiStep", {}).get("primaryStep", {})
    outcomes = {
        result["stepId"]: result for result in primary.get("individualOutcome", [])
    }
    ids = {
        step_id for step_id, primary_id in step_groups.items() if primary_id == original
    }
    ids.update(executions, outcomes, (original,))
    primary_execution = executions.get(original, {})
    device = primary_execution or next(iter(executions.values()))
    records = []
    for step_id in sorted(ids, key=lambda value: value or ""):
        execution = executions.get(step_id, primary_execution)
        step = steps.get(step_id, {})
        individual = outcomes.get(step_id, {})
        retry_index = individual.get(
            "multistepNumber", step.get("multiStep", {}).get("multistepNumber")
        )
        if retry_index is None and step_id is not None and step_id == original:
            retry_index = 0
        outcome = individual.get("outcomeSummary") or step.get("outcome", {}).get(
            "summary"
        )
        records.append({
            "matrixId": matrix["matrixId"],
            "matrixState": matrix.get("state"),
            "executionId": execution.get("id"),
            "deviceModel": execution.get("modelId", device.get("modelId")),
            "deviceVersion": execution.get(
                "deviceVersion", device.get("deviceVersion")
            ),
            "shardIndex": execution.get("shardIndex", device.get("shardIndex")),
            "stepId": step_id,
            "retryIndex": retry_index,
            "executionState": execution.get("state"),
            "stepState": step.get("state"),
            "outcome": outcome if outcome not in {"unset", "flaky"} else None,
            "evidence": step_evidence(step, matrix.get("gcsPath")),
        })
    records.sort(
        key=lambda record: (record["retryIndex"] is None, record["retryIndex"])
    )
    for index, record in enumerate(records):
        if record["retryIndex"] != index or record["outcome"] is None:
            break
        if record["outcome"] != "failure":
            continue
        record["firstFailure"] = True
        record["followedBySuccess"] = any(
            retry["outcome"] == "success"
            and retry["retryIndex"] is not None
            and retry["retryIndex"] > index
            for retry in records
        )
        break
    return records


def collect_attempts(matrices, warnings):
    scopes = {
        tuple(step.get(key) for key in STEP_SCOPE)
        for matrix in matrices
        for execution in matrix.get("testExecutions") or []
        if (step := execution.get("toolResultsStep"))
    }
    all_steps = fetch_steps({scope for scope in scopes if all(scope)}, warnings)
    groups = {}
    for scope, steps in all_steps.items():
        step_groups = {
            step_id: primary_id
            for step_id, step in steps.items()
            if (primary_id := step.get("multiStep", {}).get("primaryStepId"))
        }
        for step_id, step in steps.items():
            primary = step.get("multiStep", {}).get("primaryStep", {})
            for outcome in primary.get("individualOutcome", []):
                step_groups.setdefault(outcome["stepId"], step_id)
        groups[scope] = step_groups
    attempts = []
    for matrix in matrices:
        executions_by_group = defaultdict(dict)
        for index, execution in enumerate(matrix.get("testExecutions") or []):
            step = execution.get("toolResultsStep") or {}
            scope = tuple(step.get(key) for key in STEP_SCOPE)
            step_id = step.get("stepId")
            original = groups.get(scope, {}).get(step_id, step_id)
            standalone = index if not (all(scope) and original) else None
            executions_by_group[scope, original, standalone][step_id] = execution
        for (scope, original, _), executions in executions_by_group.items():
            attempts.extend(
                execution_attempts(
                    matrix,
                    original,
                    executions,
                    all_steps.get(scope, {}),
                    groups.get(scope, {}),
                )
            )
    if not attempts:
        warnings.append("No Firebase executions were available in matrix_ids.json")
    elif any(
        record["stepState"] is None and record["outcome"] is None for record in attempts
    ):
        warnings.append("Some Firebase executions have no Tool Results step details")
    return attempts


def publish_attempts(results, output, flank_exit_code):
    warnings = []
    try:
        matrices = load_matrices(results)
    except (OSError, ValueError) as error:
        warnings.append(f"Could not read Firebase matrix metadata: {error}")
        attempts = []
    else:
        attempts = collect_attempts(matrices, warnings)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(
        json.dumps(
            {
                "schemaVersion": 1,
                "flankExitCode": flank_exit_code,
                "attempts": attempts,
                "warnings": warnings,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    return attempts, warnings
