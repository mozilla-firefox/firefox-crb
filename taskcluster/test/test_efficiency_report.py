# Any copyright is dedicated to the Public Domain.
# http://creativecommons.org/publicdomain/zero/1.0/

import importlib.util
import json
from pathlib import Path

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


if __name__ == "__main__":
    main()
