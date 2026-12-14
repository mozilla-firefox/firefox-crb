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

    def log(tag, message):
        return f"12-10 00:00:00.000  123  123 I {tag}: {message}\n"

    def event(attempt, kind, **fields):
        payload = {
            "testId": test_name,
            "eventEnvelope": {"attemptId": attempt, "processId": 123},
            "type": kind,
            **fields,
        }
        return log("EffJson", json.dumps(payload))

    lines = [
        log("TestRunner", f"started: {test_name}"),
        event("first", "stepEnd", outcome="FAIL", verb="navigate"),
        event("first", "attemptEnd", failureOrigins=["body"]),
        event("retry", "testStart"),
    ]
    if terminal_fields is not None:
        lines.extend([
            event("retry", "attemptEnd", failureOrigins=["body"], **terminal_fields),
            log("TestRunner", f"failed: {test_name}"),
            log("TestRunner", f"finished: {test_name}"),
        ])
    (tmp_path / "logcat").write_text("".join(lines), encoding="utf-8")
    output = tmp_path / "report.html"

    report.generate_report(tmp_path, output, flank_exit_code=10)

    html = output.read_text(encoding="utf-8")
    assert f"<strong>{expected}</strong>" in html
    assert "<strong>Harness navigation</strong>" not in html


if __name__ == "__main__":
    main()
