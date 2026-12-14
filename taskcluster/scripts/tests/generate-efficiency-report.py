#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.


import argparse
import base64
import importlib.util
import json
import logging
import re
import tempfile
from collections import Counter
from html import escape
from pathlib import Path
from urllib.parse import quote
from xml.etree import ElementTree

MAX_FAILURES = 25
FLANK_INFRASTRUCTURE_ERROR = 20
ROOT = Path(__file__).resolve().parents[3]
EFFPRETTY = (
    ROOT
    / "mobile/android/fenix/app/src/androidTest/java/org/mozilla/fenix/ui/efficiency/devtools/effpretty/effpretty.py"
)
SHOT = re.compile(r"\[SHOT\] (eff-[a-f0-9-]+\.png)")
CRASH_PROCESS = re.compile(r"Process: [^,]+, PID: (\d+)")
CHECKPOINT_PHASES = {
    "source_readiness": "Source readiness",
    "arrival_readiness": "Arrival readiness",
}
BLOCKER_OBSERVATIONS = {
    "absent": "selector missing",
    "display_check_failed": "display check failed",
    "predicate_error": "display check error",
    "resolution_error": "selector lookup error",
    "transient_error": "transient selector lookup error",
    "unsupported": "unsupported selector strategy",
}
ASSERTION_DETAILS = {
    "not_found": "The expected element did not appear.",
    "wrong_state": "The element did not satisfy the expected state.",
    "still_present": "The element was expected to disappear but remained visible.",
    "appeared": "An element that was expected to stay absent appeared.",
    "never_settled": "The element did not settle into the expected state before the wait expired.",
    "collection_unsatisfied": "The collection did not satisfy the expected conditions.",
    "condition_timeout": "The condition did not become true within the wait window.",
    "not_arrived": "The expected page or element group did not become ready.",
}


def load_module(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def record_triage_event(failure, payload):
    try:
        event = json.loads(payload)
    except ValueError:
        return
    if not isinstance(event, dict) or event.get("testId") != failure["name"]:
        return

    envelope = event.get("eventEnvelope")
    if not isinstance(envelope, dict):
        envelope = {}
    attempt_id = envelope.get("attemptId")
    if attempt_id != failure.get("attempt_id"):
        if attempt_id is None:
            return
        failure["attempt_id"] = attempt_id
        for key in (
            "failed_step",
            "pending_readiness",
            "terminal",
            "process_id",
            "app_crash",
        ):
            failure.pop(key, None)
    if envelope.get("processId") is not None:
        failure["process_id"] = str(envelope["processId"])
    if event.get("type") == "attemptEnd":
        failure["terminal"] = event
    if event.get("type") != "stepEnd" or event.get("scopeType") == "LOC":
        return

    readiness = failure.pop("pending_readiness", None)
    if event.get("outcome") != "FAIL":
        return
    if event.get("verb") == "page_readiness":
        if event.get("waitPolicy") == "immediate":
            return
        failure["pending_readiness"] = event
    elif (
        event.get("verb") == "navigate"
        and event.get("failurePhase") in CHECKPOINT_PHASES
        and readiness
        and event.get("checkpointPage") == readiness.get("page")
        and event.get("readinessProfile") == readiness.get("readinessProfile")
        and (
            not event.get("navigationEdge")
            or event["navigationEdge"] == readiness.get("incomingRoute")
        )
    ):
        event["readinessBlockers"] = readiness.get("readinessBlockers")
    failure["failed_step"] = event


def finish_test(current, failures, *, interrupted=False):
    if current is None or current["status"] == "Failed":
        return
    outcome = (current.get("terminal") or {}).get("outcome")
    if outcome == "INAPPLICABLE" and not current.get("app_crash"):
        current["status"] = "Inapplicable"
        failures.append(current)
    elif current["status"] == "Skipped" and outcome == "FAIL":
        current["status"] = "Failed"
        failures.append(current)
    elif interrupted and current["status"] == "Incomplete":
        failures.append(current)


def read_failures(logcat, effpretty, *, triage=False):
    failures = []
    current = None
    painter = effpretty.Painter("off")
    tags = {tag.split(":")[0] for tag in effpretty.LOGCAT_TAGS}
    with logcat.open(encoding="utf-8", errors="replace") as source:
        for raw in source:
            kind, tag, payload = effpretty.parse(raw)
            if kind == "testrunner":
                marker = re.match(
                    r"(started|failed|ignored|assumption failed|finished): (.+)",
                    payload,
                )
                if marker:
                    action, name = marker.groups()
                    if action in {"ignored", "assumption failed"} and triage:
                        if (
                            current
                            and current["name"] == name
                            and current["status"] == "Incomplete"
                        ):
                            current["status"] = "Skipped"
                        continue
                    if action in {"ignored", "assumption failed", "finished"}:
                        if current and current["name"] == name:
                            if action == "finished":
                                finish_test(current, failures)
                            current = None
                        continue
                    if (
                        action == "started"
                        or current is None
                        or current["name"] != name
                    ):
                        finish_test(current, failures, interrupted=True)
                        current = {
                            "name": name,
                            "lines": [],
                            "screenshots": [],
                            "source": logcat,
                            "status": "Incomplete",
                        }
                    if action == "failed" and current["status"] != "Failed":
                        current["status"] = "Failed"
                        failures.append(current)
            if triage and current is not None:
                if kind == "events":
                    record_triage_event(current, payload)
                elif kind == "androidruntime":
                    crash = CRASH_PROCESS.fullmatch(payload)
                    if crash and crash[1] == current.get("process_id"):
                        current["app_crash"] = True
                        current["lines"].append(effpretty.render(raw, painter, "tag"))
            if (
                current is None
                or kind in {"events", "androidruntime"}
                or tag == "EffScreenDump"
            ):
                continue
            if tag not in tags and kind != "structured":
                continue
            rendered = effpretty.render(raw, painter, "tag")
            if rendered:
                current["lines"].append(rendered)
            shot = SHOT.search(payload) if kind == "structured" else None
            if shot:
                current["screenshots"].append(shot[1])
    finish_test(current, failures, interrupted=True)
    return failures


def read_flaky_test_names(results):
    try:
        cases = ElementTree.parse(results / "FullJUnitReport.xml").iter("testcase")
    except (OSError, ElementTree.ParseError):
        return set()
    names = Counter()
    flaky = set()
    for case in cases:
        name = f"{case.get('name')}({case.get('classname')})"
        names[name] += 1
        if case.get("flaky") == "true":
            flaky.add(name)
    return {name for name in flaky if names[name] == 1}


def junit_may_contain_skips(results):
    try:
        report = ElementTree.parse(results / "FullJUnitReport.xml")
    except (OSError, ElementTree.ParseError):
        return True
    suites = list(report.iter("testsuite"))
    return (
        not suites
        or any(
            suite.get("skipped") != "0" or suite.get("disabled", "0") != "0"
            for suite in suites
        )
        or next(report.iter("skipped"), None) is not None
    )


def readiness_detail(step, phase="Page readiness"):
    page = step.get("checkpointPage") or step.get("page")
    target = f" for {page}" if page else ""
    profile = step.get("readinessProfile")
    if profile:
        target += f" ({profile.replace('_', ' ').lower()})"
    detail = f"{phase} check failed{target}."
    blockers = []
    observations = step.get("readinessBlockers")
    if isinstance(observations, list):
        for item in observations[:4]:
            if not isinstance(item, dict):
                continue
            selector = item.get("selector")
            observation = item.get("observation")
            if isinstance(selector, str) and isinstance(observation, str):
                if selector and observation in BLOCKER_OBSERVATIONS:
                    blockers.append(f"{selector} ({BLOCKER_OBSERVATIONS[observation]})")
    if blockers:
        detail += " Final blockers include " + ", ".join(blockers) + "."
    return detail


def navigation_detail(step):
    phase = step.get("failurePhase")
    page = step.get("page")
    target = f" for {page}" if page else ""
    if phase in CHECKPOINT_PHASES:
        return readiness_detail(step, CHECKPOINT_PHASES[phase])
    if phase == "planning":
        if step.get("failure") == "no_path" and step.get("from") and page:
            return f"Route planning found no path from {step['from']} to {page}."
        return f"Route planning failed{target}."
    if phase == "identity_check":
        return f"The initial page identity check failed{target}."

    edge = step.get("navigationEdge")
    route = f" on {edge.replace('->', ' → ')}" if edge else target
    if phase == "edge_effect":
        return f"A route effect failed{route}."
    if phase == "edge_step":
        index = step.get("navigationStepIndex")
        number = f" {index + 1}" if isinstance(index, int) and index >= 0 else ""
        kind = step.get("navigationStepKind")
        action = f" ({kind})" if kind else ""
        return f"Route step{number}{action} failed{route}."
    return (
        f"A navigation step targeting {page} failed."
        if page
        else "A navigation step failed."
    )


def test_triage(failure):
    terminal = failure.get("terminal") or {}
    origins = terminal.get("failureOrigins") or []
    step = failure.get("failed_step") or {}
    kind = terminal.get("terminalFailureKind")
    reason = terminal.get("terminalFailureReason")
    if not isinstance(reason, str):
        reason = None
    assertion_detail = ASSERTION_DETAILS.get(
        reason, "A test check reported a failed assertion."
    )
    if failure.get("app_crash"):
        return "App crash", "AndroidRuntime reported a crash in the test's app process."
    if failure["status"] == "Inapplicable":
        detail = (
            "This test requires a camera on the device."
            if reason == "camera_unavailable"
            else "A required capability was unavailable in this configuration."
        )
        return "Inapplicable", detail
    if kind == "infrastructure":
        detail = {
            "device_connection_lost": "The device connection was lost during the attempt.",
            "camera_service_unavailable": "The device advertises a camera, but the camera service could not enumerate one.",
        }.get(reason, "The runner reported an infrastructure error during the attempt.")
        if "cleanup" in origins and "body" in origins:
            detail += " Cleanup also failed."
        return "Test infrastructure", detail
    if "setup" in origins:
        return "Harness setup", "The attempt ended during setup."
    if "cleanup" in origins and "body" not in origins:
        return "Harness cleanup", "The attempt recorded a cleanup failure."
    if "outerRule" in origins:
        return "Harness lifecycle", "An outer test rule reported a failure."
    if failure["status"] == "Incomplete" and "body" not in origins:
        return "Unknown", "The available evidence did not identify a failing phase."

    if kind == "locator":
        label = "Selector lookup"
        detail = {
            "not_found": "The required selector was missing.",
            "unsupported_strategy": "The selector could not be queried with this lookup strategy.",
            "resolution_error": "The selector lookup raised an error.",
        }.get(reason, "A harness lookup failed.")
        if step.get("verb") == "navigate":
            detail += " " + navigation_detail(step)
        elif step.get("failure") == reason and step.get("selector"):
            detail += f" The selector was {step['selector']}."
    elif kind == "assertion" and reason is not None and reason != step.get("failure"):
        label, detail = "Test assertion", assertion_detail
        if (
            step.get("verb") == "navigate"
            and step.get("navigationFailureReason") == reason
        ):
            detail += " " + navigation_detail(step)
    elif step.get("verb") == "page_readiness":
        label, detail = "Harness readiness", readiness_detail(step)
    elif step.get("verb") == "navigate" or step.get("navigationEdge"):
        label, detail = "Harness navigation", navigation_detail(step)
    elif kind == "harness" or step.get("failureCategory") == "harness":
        label, detail = "Harness step", "A harness operation reported a failure."
    elif (
        kind == "assertion"
        or step.get("failureCategory") == "assertion"
        or terminal.get("terminalThrowableType")
        in {
            "java.lang.AssertionError",
            "org.junit.ComparisonFailure",
            "junit.framework.AssertionFailedError",
        }
    ):
        label, detail = "Test assertion", assertion_detail
    else:
        label, detail = "Test failed", "The test runner recorded a failure."
    if "cleanup" in origins:
        detail += " Cleanup also failed."
    return label, detail


def render_triage(
    failures, matrices, flank_exit_code, flaky_tests, *, has_matrix_results, has_flakes
):
    parts = ["<h2>Failure triage</h2>", "<ul>"]
    infra_error = flank_exit_code == FLANK_INFRASTRUCTURE_ERROR or any(
        matrix.get("state") == "ERROR"
        or any(
            execution.get("state") == "ERROR"
            for execution in matrix.get("testExecutions") or []
        )
        for matrix in matrices
    )
    if infra_error:
        evidence = (
            ' <a href="#matrix-results">Open Firebase results</a>.'
            if has_matrix_results
            else ""
        )
        parts.append(
            "<li><strong>Firebase infrastructure</strong> — Firebase Test Lab reported "
            "an infrastructure failure. Consider rerunning the job after checking for "
            "an automatic retry or outage." + evidence + "</li>"
        )

    categories = set()
    names = Counter(failure["name"] for failure in failures)
    for index, failure in enumerate(failures, 1):
        label, detail = test_triage(failure)
        name = failure["name"]
        action = "Investigate before rerunning."
        if failure["status"] == "Failed" and name in flaky_tests and names[name] == 1:
            label = "Passed after retry"
            action = "Review the first failed attempt."
        elif label == "Inapplicable":
            action = "Use a configuration that supplies the required capability."
        elif label == "Test infrastructure":
            action = "Check the device and runner logs."
        elif label == "Unknown":
            action = "Inspect the Treeherder job log."
        phase = (failure.get("failed_step") or {}).get("failurePhase")
        category = (label, phase if label == "Harness navigation" else None)
        if category in categories:
            continue
        categories.add(category)
        evidence = (
            f' <a href="#failure-{index}">See {escape(name)} details</a>.'
            if index <= MAX_FAILURES
            else " See the job log for details."
        )
        parts.append(
            f"<li><strong>{label}</strong> — {escape(detail)} {action}{evidence}</li>"
        )
    if not infra_error and not categories:
        parts.append(
            "<li><strong>Unknown</strong> — No failure boundary could be determined. "
            "Inspect the Treeherder job log.</li>"
        )
    parts.append("</ul>")
    if has_flakes:
        parts.append(
            '<p><a href="HtmlFlakyReport.html">Tests that passed after retry</a></p>'
        )
    return parts


def generate_report(
    artifacts, output, warnings=(), results=None, *, flank_exit_code=None, attempts=None
):
    effpretty = load_module(EFFPRETTY)
    failures = []
    logcats = sorted(
        path
        for name in ("logcat", "logcat.txt")
        for path in artifacts.rglob(name)
        if path.is_file()
        and not (name == "logcat.txt" and path.with_name("logcat").is_file())
    )
    for logcat in logcats:
        failures.extend(
            read_failures(logcat, effpretty, triage=flank_exit_code is not None)
        )
    first_failures = [
        attempt for attempt in attempts or [] if attempt.get("firstFailure")
    ]
    if flank_exit_code == 0:
        failures = [
            failure for failure in failures if failure["status"] == "Inapplicable"
        ]
        if not failures and not first_failures:
            for warning in warnings:
                logging.warning("Could not verify inapplicable outcomes: %s", warning)
            return
        title = "Firebase attempt results" if first_failures else "Inapplicable tests"
    elif any(failure["status"] == "Inapplicable" for failure in failures):
        failures.sort(key=lambda failure: failure["status"] == "Inapplicable")
        title = "Failed, incomplete, and inapplicable tests"
    else:
        title = "Failed and incomplete tests"
    parts = [
        f"""<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>"""
        """
<style>
body { margin: 1rem; font-family: sans-serif; overflow-wrap: anywhere; }
section { margin-block: 2rem; }
.log-and-screenshot { display: flex; gap: 1rem; align-items: start; }
pre { flex: 1; min-inline-size: 0; margin: 0; overflow: auto; white-space: pre; line-height: 1.5; }
img { inline-size: 30%; max-inline-size: 360px; block-size: auto; }
</style><body>"""
        f"<h1>{title}</h1>"
    ]
    results = results or artifacts
    matrix_file = results / "matrix_ids.json"
    matrices = []
    roots = []
    if matrix_file.is_file():
        try:
            matrices = list(json.loads(matrix_file.read_text()).values())
            roots = sorted({
                matrix["gcsPath"].removeprefix("gs://").rstrip("/").rsplit("/", 1)[0]
                for matrix in matrices
                if matrix.get("gcsPath")
            })
        except (OSError, ValueError) as error:
            warnings = [*warnings, str(error)]
    if flank_exit_code is not None and (flank_exit_code != 0 or failures):
        parts.extend(
            render_triage(
                failures,
                matrices,
                flank_exit_code,
                read_flaky_test_names(results),
                has_matrix_results=bool(roots),
                has_flakes=output.with_name("HtmlFlakyReport.html").is_file(),
            )
        )
    if attempts is not None:
        parts.append(
            '<p><a href="FirebaseAttempts.json">Firebase attempt records (JSON)</a></p>'
        )
    if first_failures:
        parts.append("<h2>First failed attempts</h2><ul>")
        for attempt in first_failures:
            label = escape(attempt["executionId"] or attempt["matrixId"])
            if attempt["followedBySuccess"]:
                label += " — passed on retry"
            evidence = " · ".join(
                f'<a href="{escape(link["url"])}">{"Logcat" if link["kind"] == "logcat" else "JUnit results"}</a>'
                for link in attempt["evidence"]
            )
            parts.append(
                f"<li>{label} — {evidence or 'No attempt files were available'}</li>"
            )
        parts.append("</ul>")
    for index, root in enumerate(roots):
        url = "https://console.cloud.google.com/storage/browser/" + quote(
            root, safe="/"
        )
        anchor = ' id="matrix-results"' if index == 0 else ""
        parts.append(
            f'<p{anchor}><a href="{escape(url)}">Matrix results root: {escape(root)}</a></p>'
        )
    for warning in warnings:
        parts.append("<p>Artifact collection warning: " + escape(warning) + "</p>")
    if not logcats and not first_failures:
        parts.append("<p>No logcat files were available.</p>")
    elif logcats and not failures:
        parts.append(
            "<p>No failed or incomplete tests were recorded in the collected logs.</p>"
        )
    if len(failures) > MAX_FAILURES:
        parts.append(
            f"<p>Showing the first {MAX_FAILURES} of {len(failures)} reported tests; remaining tests omitted to limit file size.</p>"
        )
    for index, failure in enumerate(failures[:MAX_FAILURES], 1):
        parts.append(
            f'<section id="failure-{index}"><h2>'
            + failure["status"]
            + ": "
            + escape(failure["name"])
            + '</h2><div class="log-and-screenshot"><pre tabindex="0" aria-label="Structured log">'
        )
        parts.append(escape("\n".join(failure["lines"])))
        parts.append("</pre>")
        for name in reversed(failure["screenshots"]):
            candidates = list(failure["source"].parent.rglob(name))
            if len(candidates) == 1:
                encoded = base64.b64encode(candidates[0].read_bytes()).decode("ascii")
                parts.append(
                    f'<img src="data:image/png;base64,{encoded}" alt="Last recorded screenshot for this test">'
                )
                break
        else:
            parts.append("<p>No screenshot available.</p>")
        parts.append("</div></section>")
    parts.append("</body></html>")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text("\n".join(parts), encoding="utf-8")
    logging.info(
        "Report: %d logcats, %d failed or incomplete tests, %d shown, %d bytes",
        len(logcats),
        len(failures),
        min(len(failures), MAX_FAILURES),
        output.stat().st_size,
    )


def main():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    parser = argparse.ArgumentParser(
        description="Report failed, incomplete, or inapplicable tests with diagnostics."
    )
    parser.add_argument("--results", type=Path, required=True)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--fetch", action="store_true")
    parser.add_argument(
        "--flank-exit-code",
        type=int,
        help="Include failure triage for this Flank exit code",
    )
    args = parser.parse_args()
    output = args.output or args.results.parent / "HtmlEfficiencyReport.html"
    if args.fetch:
        attempts = None
        warnings = []
        if args.flank_exit_code is not None:
            firebase = load_module(Path(__file__).with_name("firebase_attempts.py"))
            attempts, warnings = firebase.publish_attempts(
                args.results,
                output.with_name(firebase.ARTIFACT_NAME),
                args.flank_exit_code,
            )
        with tempfile.TemporaryDirectory(prefix="efficiency-report-") as directory:
            artifacts = Path(directory)
            if args.flank_exit_code != 0 or junit_may_contain_skips(args.results):
                try:
                    collector = load_module(
                        Path(__file__).with_name("copy-artifacts-from-ftl.py")
                    )
                    warnings.extend(
                        collector.fetch_efficiency_artifacts(args.results, artifacts)
                    )
                except (OSError, ValueError) as error:
                    warnings.append(str(error))
            elif not any(attempt.get("firstFailure") for attempt in attempts or []):
                for warning in warnings:
                    logging.warning("%s", warning)
                return
            generate_report(
                artifacts,
                output,
                warnings,
                args.results,
                flank_exit_code=args.flank_exit_code,
                attempts=attempts,
            )
    else:
        generate_report(args.results, output, flank_exit_code=args.flank_exit_code)


if __name__ == "__main__":
    main()
