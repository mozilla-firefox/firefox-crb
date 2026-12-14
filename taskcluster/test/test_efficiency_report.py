# Any copyright is dedicated to the Public Domain.
# http://creativecommons.org/publicdomain/zero/1.0/

import importlib.util
import io
import json
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest
from mozunit import main

REPORT_PATH = (
    Path(__file__).resolve().parents[1] / "scripts/tests/generate-efficiency-report.py"
)
SPEC = importlib.util.spec_from_file_location("efficiency_report", REPORT_PATH)
report = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(report)


def log(tag, message):
    return f"12-10 00:00:00.000  123  123 I {tag}: {message}\n"


def event(test_name, attempt, kind, **fields):
    payload = {
        "testId": test_name,
        "eventEnvelope": {"attemptId": attempt, "processId": 123},
        "type": kind,
        **fields,
    }
    return log("EffJson", json.dumps(payload))


@pytest.mark.parametrize(
    "terminal_fields, expected",
    [
        (
            {"terminalThrowableType": "java.lang.AssertionError"},
            "Test assertion",
        ),
        (None, "Unknown"),
    ],
)
def test_triage_uses_only_the_final_attempt(tmp_path, terminal_fields, expected):
    test_name = "journey(org.mozilla.fenix.JourneyTest)"

    lines = [
        log("TestRunner", f"started: {test_name}"),
        event(test_name, "first", "stepEnd", outcome="FAIL", verb="navigate"),
        event(test_name, "first", "attemptEnd", failureOrigins=["body"]),
        event(test_name, "retry", "testStart"),
    ]
    if terminal_fields is not None:
        lines.extend([
            event(
                test_name,
                "retry",
                "attemptEnd",
                failureOrigins=["body"],
                **terminal_fields,
            ),
            log("TestRunner", f"failed: {test_name}"),
            log("TestRunner", f"finished: {test_name}"),
        ])
    (tmp_path / "logcat").write_text("".join(lines), encoding="utf-8")
    output = tmp_path / "report.html"

    report.generate_report(tmp_path, output, flank_exit_code=10)

    html = output.read_text(encoding="utf-8")
    assert f"<strong>{expected}</strong>" in html
    assert "<strong>Harness navigation</strong>" not in html


@pytest.mark.parametrize(
    "kind, reason, label",
    [
        ("assertion", "wrong_state", "Test assertion"),
        ("locator", "unsupported_strategy", "Selector lookup"),
        ("infrastructure", "device_connection_lost", "Test infrastructure"),
        ("infrastructure", "camera_service_unavailable", "Test infrastructure"),
        ("harness", "condition_error", "Harness step"),
    ],
)
def test_triage_prefers_typed_terminal_cause(tmp_path, kind, reason, label):
    name = "journey(org.mozilla.fenix.JourneyTest)"
    lines = [
        log("TestRunner", f"started: {name}"),
        event(
            name,
            "first",
            "stepEnd",
            outcome="FAIL",
            verb="verify",
            failure="resolution_error",
            failureCategory="infrastructure",
        ),
        event(
            name,
            "first",
            "attemptEnd",
            outcome="FAIL",
            failureOrigins=["body"],
            terminalFailureKind=kind,
            terminalFailureReason=reason,
        ),
        log("TestRunner", f"failed: {name}"),
        log("TestRunner", f"finished: {name}"),
    ]
    (tmp_path / "logcat").write_text("".join(lines), encoding="utf-8")
    output = tmp_path / "report.html"

    report.generate_report(tmp_path, output, flank_exit_code=10)

    html = output.read_text(encoding="utf-8")
    assert f"<strong>{label}</strong>" in html
    assert "<strong>Inapplicable</strong>" not in html
    if reason == "camera_service_unavailable":
        assert "The device advertises a camera" in html


@pytest.mark.parametrize(
    "navigation_reason, terminal_reason, label, has_route",
    [
        ("not_found", "not_found", "Test assertion", True),
        ("wrong_state", "not_found", "Test assertion", False),
        (None, None, "Harness navigation", True),
    ],
)
def test_assertion_retains_relevant_navigation_context(
    tmp_path, navigation_reason, terminal_reason, label, has_route
):
    name = "journey(org.mozilla.fenix.JourneyTest)"
    lines = [
        log("TestRunner", f"started: {name}"),
        event(
            name,
            "first",
            "stepEnd",
            outcome="FAIL",
            verb="navigate",
            failure="action_failed",
            failurePhase="edge_step",
            navigationFailureReason=navigation_reason,
            navigationEdge="HomePage->SettingsPage",
            navigationStepIndex=1,
        ),
        event(
            name,
            "first",
            "attemptEnd",
            outcome="FAIL",
            failureOrigins=["body"],
            terminalFailureKind="assertion",
            terminalFailureReason=terminal_reason,
        ),
        log("TestRunner", f"failed: {name}"),
        log("TestRunner", f"finished: {name}"),
    ]
    (tmp_path / "logcat").write_text("".join(lines), encoding="utf-8")
    output = tmp_path / "report.html"

    report.generate_report(tmp_path, output, flank_exit_code=10)

    html = output.read_text(encoding="utf-8")
    assert f"<strong>{label}</strong>" in html
    assert ("Route step 2 failed on HomePage → SettingsPage." in html) == has_route
    if terminal_reason == "not_found":
        assert "The expected element did not appear." in html


@pytest.mark.parametrize(
    "reason, detail",
    [
        ("never_settled", "The element did not settle"),
        ("collection_unsatisfied", "The collection did not satisfy"),
        ("not_arrived", "The expected page or element group did not become ready"),
    ],
)
def test_typed_assertion_has_specific_diagnostics(reason, detail):
    label, message = report.test_triage({
        "status": "Failed",
        "terminal": {
            "terminalFailureKind": "assertion",
            "terminalFailureReason": reason,
        },
    })

    assert label == "Test assertion"
    assert detail in message


@pytest.mark.parametrize("terminal_before_assumption", [True, False])
def test_green_report_preserves_inapplicable_and_omits_ordinary_skip(
    tmp_path, terminal_before_assumption
):
    name = "needsCamera(org.mozilla.fenix.JourneyTest)"
    skipped = "ordinarySkip(org.mozilla.fenix.JourneyTest)"
    assumption = log("TestRunner", f"assumption failed: {name}")
    terminal = event(
        name,
        "first",
        "attemptEnd",
        outcome="INAPPLICABLE",
        failureOrigins=[],
        terminalFailureKind="inapplicable",
        terminalFailureReason="camera_unavailable",
    )
    lines = [
        log("TestRunner", f"started: {name}"),
        *(
            (terminal, assumption)
            if terminal_before_assumption
            else (assumption, terminal)
        ),
        log("TestRunner", f"finished: {name}"),
        log("TestRunner", f"started: {skipped}"),
        event(skipped, "second", "attemptEnd", outcome="SKIP"),
        log("TestRunner", f"assumption failed: {skipped}"),
        log("TestRunner", f"finished: {skipped}"),
    ]
    (tmp_path / "logcat").write_text("".join(lines), encoding="utf-8")
    output = tmp_path / "report.html"

    report.generate_report(tmp_path, output, flank_exit_code=0)

    html = output.read_text(encoding="utf-8")
    assert "<strong>Inapplicable</strong>" in html
    assert "This test requires a camera" in html
    assert skipped not in html


def test_green_run_with_only_an_ordinary_skip_has_no_report(tmp_path):
    name = "ordinarySkip(org.mozilla.fenix.JourneyTest)"
    lines = [
        log("TestRunner", f"started: {name}"),
        event(name, "first", "attemptEnd", outcome="SKIP"),
        log("TestRunner", f"assumption failed: {name}"),
        log("TestRunner", f"finished: {name}"),
    ]
    (tmp_path / "logcat").write_text("".join(lines), encoding="utf-8")
    output = tmp_path / "report.html"

    report.generate_report(tmp_path, output, flank_exit_code=0)

    assert not output.exists()


def test_green_run_logs_evidence_collection_warnings_without_a_report(tmp_path, caplog):
    output = tmp_path / "report.html"

    report.generate_report(
        tmp_path,
        output,
        warnings=["Could not collect a Firebase logcat"],
        flank_exit_code=0,
    )

    assert not output.exists()
    assert (
        "Could not verify inapplicable outcomes: Could not collect a Firebase logcat"
        in caplog.text
    )


def test_failed_cleanup_is_not_hidden_by_an_assumption_marker(tmp_path):
    name = "needsCamera(org.mozilla.fenix.JourneyTest)"
    lines = [
        log("TestRunner", f"started: {name}"),
        log("TestRunner", f"assumption failed: {name}"),
        event(
            name,
            "first",
            "attemptEnd",
            outcome="FAIL",
            bodyOutcome="INAPPLICABLE",
            failureOrigins=["cleanup"],
            terminalFailureKind="harness",
            terminalFailureReason="cleanup_failed",
        ),
        log("TestRunner", f"finished: {name}"),
    ]
    (tmp_path / "logcat").write_text("".join(lines), encoding="utf-8")
    output = tmp_path / "report.html"

    report.generate_report(tmp_path, output, flank_exit_code=10)

    html = output.read_text(encoding="utf-8")
    assert "<strong>Harness cleanup</strong>" in html
    assert "<strong>Inapplicable</strong>" not in html


@pytest.mark.parametrize(
    "xml, expected",
    [
        ('<testsuite skipped="0"><testcase /></testsuite>', False),
        ('<testsuite skipped="1"><testcase><skipped /></testcase></testsuite>', True),
        ('<testsuite skipped="0" disabled="1"><testcase /></testsuite>', True),
        ("<testsuite><testcase /></testsuite>", True),
        (None, True),
    ],
)
def test_green_report_only_skips_collection_when_junit_confirms_no_skips(
    tmp_path, xml, expected
):
    if xml is not None:
        (tmp_path / "FullJUnitReport.xml").write_text(xml, encoding="utf-8")

    assert report.junit_may_contain_skips(tmp_path) is expected


@pytest.fixture
def firebase_report(tmp_path, monkeypatch):
    firebase = report.load_module(REPORT_PATH.with_name("firebase_attempts.py"))
    collector = report.load_module(REPORT_PATH.with_name("copy-artifacts-from-ftl.py"))
    modules = {
        "firebase_attempts": firebase,
        "copy-artifacts-from-ftl": collector,
        "effpretty": report.load_module(report.EFFPRETTY),
    }
    monkeypatch.setattr(report, "load_module", lambda path: modules[path.stem])
    results = tmp_path / "results"
    results.mkdir()
    (results / "FullJUnitReport.xml").write_text(
        '<testsuite skipped="0"><testcase /></testsuite>', encoding="utf-8"
    )
    launcher = ["report", "--fetch", "--results", str(results), "--flank-exit-code"]
    monkeypatch.setattr(
        firebase.subprocess, "check_output", lambda *a, **kw: "test-token"
    )

    def run(matrix, pages, exit_code=0):
        (results / "matrix_ids.json").write_text(
            json.dumps({"matrix": matrix}), encoding="utf-8"
        )
        requested_pages = []

        def request_page(request, timeout):
            url = urlsplit(request.full_url)
            assert url.netloc == "toolresults.googleapis.com"
            assert url.path.endswith(
                "/projects/test-project/histories/history/executions/run/steps"
            )
            assert request.get_header("Authorization") == "Bearer test-token"
            page = parse_qs(url.query).get("pageToken", [""])[0]
            requested_pages.append(page)
            response = pages[page]
            if isinstance(response, OSError):
                raise response
            return io.BytesIO(json.dumps(response).encode())

        monkeypatch.setattr(firebase, "urlopen", request_page)
        monkeypatch.setattr(sys, "argv", [*launcher, str(exit_code)])
        report.main()
        artifact = json.loads((tmp_path / "FirebaseAttempts.json").read_text())
        html = tmp_path / "HtmlEfficiencyReport.html"
        return artifact, html.read_text() if html.exists() else None, requested_pages

    return run, collector


def firebase_execution(execution_id, step_id, shard_index, *, state="FINISHED"):
    return {
        "id": execution_id,
        "modelId": "MediumPhone.arm",
        "deviceVersion": "34",
        "state": state,
        "shardIndex": shard_index,
        "toolResultsStep": {
            "projectId": "test-project",
            "historyId": "history",
            "executionId": "run",
            "stepId": step_id,
        },
    }


@pytest.mark.parametrize(
    "retry_listed_by_flank, retry_points_to_primary",
    [(False, True), (True, True), (True, False)],
)
def test_firebase_reports_first_failure_on_a_green_run(
    firebase_report, monkeypatch, retry_listed_by_flank, retry_points_to_primary
):
    run, collector = firebase_report
    monkeypatch.setattr(
        collector,
        "fetch_efficiency_artifacts",
        lambda *_: pytest.fail("green run fetched logs"),
    )
    first_uri = "gs://test-bucket/matrix_0/device-shard_2/logcat#1360383693690000"
    retry_uri = "gs://test-bucket/matrix_0/device-shard_2-rerun_1/logcat"
    original = {
        "stepId": "first",
        "state": "complete",
        "outcome": {"summary": "flaky"},
        "multiStep": {
            "primaryStepId": "first",
            "primaryStep": {
                "individualOutcome": [
                    {"stepId": "first", "outcomeSummary": "failure"},
                    {
                        "stepId": "retry",
                        "outcomeSummary": "success",
                        "multistepNumber": 1,
                    },
                ]
            },
        },
        "testExecutionStep": {
            "toolExecution": {
                "toolOutputs": [
                    {"output": {"fileUri": first_uri}},
                    {
                        "output": {
                            "fileUri": "https://storage.googleapis.com/test-bucket/matrix_0/device%20name/test_result_1.xml"
                        }
                    },
                    {
                        "output": {
                            "fileUri": "https://storage.googleapis.com/test-bucket/matrix_0/device-shard_2/logcat?generation=1360383693690000"
                        }
                    },
                    {"output": {"fileUri": "gs://different-bucket/matrix_0/logcat"}},
                ]
            }
        },
    }
    retry = {
        "stepId": "retry",
        "state": "complete",
        "outcome": {"summary": "success"},
        "testExecutionStep": {"toolExecution": {"toolLogs": [{"fileUri": retry_uri}]}},
    }
    if retry_points_to_primary:
        retry["multiStep"] = {"primaryStepId": "first", "multistepNumber": 1}
    passed = {
        "stepId": "passed",
        "state": "complete",
        "outcome": {"summary": "success"},
    }
    executions = [
        firebase_execution("execution-one", "first", 2),
        firebase_execution("execution-two", "passed", 3),
    ]
    if retry_listed_by_flank:
        executions.insert(
            0, firebase_execution("execution-retry", "retry", 2, state="RUNNING")
        )
    artifact, html, requested_pages = run(
        {
            "gcsPath": "test-bucket/matrix_0/",
            "testExecutions": executions,
        },
        {
            "": {"steps": [retry, passed], "nextPageToken": "next"},
            "next": {"steps": [original]},
        },
    )

    assert requested_pages == ["", "next"]
    assert artifact["warnings"] == []
    attempts = artifact["attempts"]
    assert [(a["shardIndex"], a["retryIndex"], a["outcome"]) for a in attempts] == [
        (2, 0, "failure"),
        (2, 1, "success"),
        (3, 0, "success"),
    ]
    first, second, _ = attempts
    assert first["executionId"] == "execution-one"
    assert second["executionId"] == (
        "execution-retry" if retry_listed_by_flank else "execution-one"
    )
    assert second["executionState"] == (
        "RUNNING" if retry_listed_by_flank else "FINISHED"
    )
    assert first["firstFailure"] and first["followedBySuccess"]
    assert not second.get("firstFailure")
    assert first["evidence"] == [
        {
            "kind": "logcat",
            "url": "https://storage.cloud.google.com/test-bucket/matrix_0/device-shard_2/logcat?generation=1360383693690000",
        },
        {
            "kind": "junit",
            "url": "https://storage.cloud.google.com/test-bucket/matrix_0/device%20name/test_result_1.xml",
        },
    ]
    assert first["evidence"][0]["url"] in html
    assert first["evidence"][1]["url"] in html
    assert second["evidence"][0]["url"] not in html
    assert "FirebaseAttempts.json" in html
    assert "passed on retry" in html


def test_firebase_retains_an_interrupted_attempt_without_a_result(
    firebase_report, monkeypatch
):
    run, collector = firebase_report
    monkeypatch.setattr(collector, "fetch_efficiency_artifacts", lambda *_: [])
    artifact, html, _ = run(
        {
            "state": "CANCELLED",
            "testExecutions": [
                firebase_execution(
                    "execution-one", "interrupted", 0, state="CANCELLED"
                ),
                {"id": "execution-two", "shardIndex": 1, "state": "CANCELLED"},
            ],
        },
        {
            "": {
                "steps": [{"stepId": "interrupted", "state": "inProgress"}],
                "nextPageToken": "next",
            },
            "next": OSError("provider unavailable"),
        },
        exit_code=10,
    )

    first, second = artifact["attempts"]
    assert first["executionState"] == "CANCELLED"
    assert first["stepState"] == "inProgress"
    assert second["executionState"] == "CANCELLED"
    assert second["stepId"] is None
    assert all(
        attempt["outcome"] is None and not attempt.get("firstFailure")
        for attempt in (first, second)
    )
    assert any("provider unavailable" in warning for warning in artifact["warnings"])
    assert "FirebaseAttempts.json" in html
    assert "First failed attempts" not in html


@pytest.mark.parametrize("primary_outcome, retry_index", [(None, 1), ("success", 2)])
def test_firebase_does_not_label_retry_first_failure_with_missing_earlier_outcome(
    firebase_report, monkeypatch, primary_outcome, retry_index
):
    run, collector = firebase_report
    monkeypatch.setattr(collector, "fetch_efficiency_artifacts", lambda *_: [])
    log_uri = "gs://test-bucket/matrix_0/device-retry/logcat"
    steps = [
        {
            "stepId": "retry",
            "state": "complete",
            "outcome": {"summary": "failure"},
            "multiStep": {"primaryStepId": "first", "multistepNumber": retry_index},
            "testExecutionStep": {
                "toolExecution": {"toolLogs": [{"fileUri": log_uri}]}
            },
        }
    ]
    if primary_outcome is not None:
        steps.append({
            "stepId": "first",
            "state": "complete",
            "outcome": {"summary": primary_outcome},
        })
    artifact, html, _ = run(
        {
            "gcsPath": "test-bucket/matrix_0/",
            "testExecutions": [firebase_execution("execution-one", "first", 0)],
        },
        {
            "": {"steps": steps, "nextPageToken": "next"},
            "next": OSError("provider unavailable"),
        },
        exit_code=1,
    )
    first, retry = artifact["attempts"]
    assert first["outcome"] == primary_outcome
    assert retry["retryIndex"] == retry_index
    assert retry["outcome"] == "failure"
    assert retry["evidence"] == [
        {
            "kind": "logcat",
            "url": "https://storage.cloud.google.com/test-bucket/matrix_0/device-retry/logcat",
        }
    ]
    assert not retry.get("firstFailure")
    assert "First failed attempts" not in html
    assert any("provider unavailable" in warning for warning in artifact["warnings"])


def test_firebase_publishes_attempts_for_a_clean_green_run(firebase_report):
    run, _ = firebase_report
    artifact, html, _ = run(
        {"testExecutions": [firebase_execution("execution-one", "first", 0)]},
        {
            "": {
                "steps": [
                    {
                        "stepId": "first",
                        "state": "complete",
                        "outcome": {"summary": "success"},
                    }
                ]
            }
        },
    )
    assert artifact["attempts"][0]["outcome"] == "success"
    assert html is None


if __name__ == "__main__":
    main()
