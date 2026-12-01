#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import argparse
import base64
import importlib.util
import json
import logging
import os
import re
import struct
import subprocess
from collections import Counter
from html import escape
from pathlib import Path, PurePosixPath
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[3]
EFFPRETTY = ROOT / (
    "mobile/android/fenix/app/src/androidTest/java/org/mozilla/fenix/ui/"
    "efficiency/devtools/effpretty/effpretty.py"
)
EFFVIEW = EFFPRETTY.parent.parent / "effview" / "effviewdump-v2.py"
SHOT = re.compile(r"\[SHOT\] (eff-[a-f0-9-]+\.png)")
RUNTIME_ERROR = re.compile(r"(?:\s[EF]\s+AndroidRuntime\s*:|[EF]/AndroidRuntime\s*\()")


def load_effpretty():
    spec = importlib.util.spec_from_file_location("effpretty", EFFPRETTY)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def fetch_artifacts(results, destination):
    matrices = json.loads((results / "matrix_ids.json").read_text())
    warnings = []
    roots = sorted({m["gcsPath"] for m in matrices.values() if m.get("gcsPath")})
    logging.info("Efficiency artifact collection: %d matrix roots", len(roots))
    if not roots:
        warnings.append("No GCS paths found in matrix_ids.json")
    for index, root in enumerate(roots):
        prefix = "gs://" + root.removeprefix("gs://").rstrip("/") + "/"
        for pattern in (
            "**/logcat",
            "**/logcat.txt",
            "**/artifacts/sdcard/Download/efficiency/*.png",
            "**/artifacts/sdcard/Download/efficiency/*.json",
        ):
            logging.info("Listing efficiency artifacts: %s", prefix + pattern)
            listing = subprocess.run(
                ["gcloud", "storage", "ls", prefix + pattern],
                capture_output=True,
                text=True,
                check=False,
            )
            if listing.returncode:
                if "matched no objects" in listing.stderr.lower():
                    logging.info("No artifacts matched %s", prefix + pattern)
                else:
                    warnings.append(
                        f"Could not list {prefix + pattern}: {listing.stderr}"
                    )
                continue
            for uri in listing.stdout.splitlines():
                if not uri.startswith(prefix):
                    continue
                relative = PurePosixPath(uri[len(prefix) :])
                if relative.is_absolute() or ".." in relative.parts:
                    raise ValueError(f"Invalid artifact path: {uri}")
                target = destination / str(index) / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                logging.info("Downloading efficiency artifact: %s", uri)
                copied = subprocess.run(
                    ["gcloud", "storage", "cp", uri, str(target)],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                if copied.returncode:
                    warnings.append(f"Could not download {uri}: {copied.stderr}")
    return warnings


def read_attempts(logcat, effpretty):
    attempts = []
    current = None
    in_exception = False
    painter = effpretty.Painter("off")
    tags = {tag.split(":")[0] for tag in effpretty.LOGCAT_TAGS}
    with logcat.open(encoding="utf-8", errors="replace") as source:
        for raw in source:
            kind, tag, payload = effpretty.parse(raw)
            if kind == "androidruntime" and not RUNTIME_ERROR.search(raw):
                continue
            if kind == "testrunner" and payload.startswith("started:"):
                in_exception = False
                current = {
                    "name": payload.removeprefix("started:").strip(),
                    "status": "INCOMPLETE",
                    "lines": [],
                    "screenshots": [],
                    "screen_dumps": [],
                    "source": logcat,
                    "exception": [],
                    "evidence": [],
                    "failed_checks": [],
                    "evidence_errors": 0,
                }
                attempts.append(current)
            if current is None:
                current = {
                    "name": "Run setup / diagnostics",
                    "status": "DIAGNOSTIC",
                    "lines": [],
                    "screenshots": [],
                    "screen_dumps": [],
                    "source": logcat,
                    "exception": [],
                    "evidence": [],
                    "failed_checks": [],
                    "evidence_errors": 0,
                }
                attempts.append(current)
            if kind == "testrunner":
                if payload == "----- begin exception -----":
                    in_exception = True
                    continue
                if payload == "----- end exception -----":
                    in_exception = False
                    continue
                if in_exception:
                    current["exception"].append(payload)
                    continue
                if payload.startswith("failed:"):
                    current["status"] = "FAIL"
                elif payload.startswith("ignored:"):
                    current["status"] = "SKIP"
                elif payload.startswith("finished:") and current["status"] in {
                    "INCOMPLETE",
                    "CRASH",
                }:
                    current["status"] = "PASS"
            if kind == "androidruntime" and current["status"] == "INCOMPLETE":
                current["status"] = "CRASH"
            if kind == "events":
                try:
                    event = json.loads(payload)
                    if not isinstance(event, dict):
                        raise ValueError("Expected an event object")
                except ValueError:
                    current["evidence_errors"] += 1
                    continue
                if (
                    event.get("type") == "stepEnd"
                    and event.get("outcome") == "FAIL"
                    and event.get("scopeType") == "CMD"
                ):
                    current["failed_checks"].append(event)
                if event.get("type") in {
                    "state",
                    "stateSnapshot",
                    "isolation",
                    "attemptEnd",
                }:
                    current["evidence"].append(event)
                continue
            if tag is not None and tag not in tags:
                continue
            if tag is None and kind != "structured":
                continue
            rendered = effpretty.render(raw, painter, "tag")
            if rendered:
                destination = "screen_dumps" if tag == "EffScreenDump" else "lines"
                current[destination].append(rendered)
            shot = SHOT.search(payload) if kind == "structured" else None
            if shot:
                current["screenshots"].append((shot[1], payload))
    return [
        attempt
        for attempt in attempts
        if attempt["lines"] or attempt["screen_dumps"] or attempt["evidence"]
    ]


def evidence_value(value):
    return escape(
        json.dumps(value, ensure_ascii=False) if not isinstance(value, str) else value
    )


def render_record(record):
    return "<pre>" + escape(json.dumps(record, indent=2, ensure_ascii=False)) + "</pre>"


def render_evidence_summary(attempt):
    parts = []
    for event in attempt["evidence"]:
        if event["type"] == "attemptEnd":
            parts.append(
                "<p><strong>Recorded outcomes:</strong> Test body: "
                + evidence_value(event.get("bodyOutcome", "Unavailable"))
                + " · Cleanup: "
                + evidence_value(event.get("cleanupOutcome", "Unavailable"))
                + " · Finalization complete: "
                + evidence_value(event.get("complete", "Unavailable"))
                + "</p>"
            )
            if event.get("failedCleanupStages"):
                parts.append(
                    "<p>Failed cleanup stages: "
                    + evidence_value(event["failedCleanupStages"])
                    + "</p>"
                )
        elif event["type"] == "isolation" and event.get("verified") is False:
            parts.append(
                '<p><strong class="failure">✖ Recorded isolation boundary: '
                + evidence_value(event.get("phase", "Unavailable"))
                + "</strong> · Violations: "
                + evidence_value(event.get("violations", "Unavailable"))
                + "</p>"
            )
    if not any(e["type"] == "attemptEnd" for e in attempt["evidence"]):
        parts.append(
            "<p>Test-body and cleanup outcomes unavailable: no finalization record was captured.</p>"
        )
    return "".join(parts)


def render_state_evidence(attempt):
    phases = {}
    for event in attempt["evidence"]:
        phases.setdefault(event.get("phase", "Finalization"), []).append(event)
    parts = ["<details><summary>State evidence</summary>"]
    parts.append(
        "<p>Recorded phases are shown in log order. Snapshots describe their capture phase; "
        "afterCleanup is not the state at failure. Changes and observed values are not "
        "automatically violations. No screenshot-to-state correlation is inferred.</p>"
    )
    if attempt["evidence_errors"]:
        parts.append(
            f"<p>⚠ {attempt['evidence_errors']} structured event records could not be decoded; evidence may be incomplete.</p>"
        )
    if not phases:
        parts.append("<p>No state or finalization evidence was recorded.</p>")
    for phase, events in phases.items():
        parts.append("<details><summary>" + evidence_value(phase) + "</summary>")
        snapshots = {}
        for event in events:
            if event["type"] == "stateSnapshot":
                envelope = event.get("eventEnvelope", {})
                key = (
                    envelope.get("dispatchAttemptId"),
                    envelope.get("attemptId"),
                    event.get("snapshotId"),
                )
                snapshots.setdefault(key, []).append(event)
            else:
                label = {
                    "state": "Recorded state",
                    "isolation": "Isolation check",
                    "attemptEnd": "Finalization",
                }[event["type"]]
                if event["type"] == "isolation":
                    label += " · Verified: " + str(event.get("verified", "Unavailable"))
                    if event.get("violations"):
                        label += " · " + str(event["violations"])
                parts.append(
                    "<details><summary>"
                    + escape(label)
                    + "</summary>"
                    + render_record(event)
                    + "</details>"
                )
        for key, chunks in snapshots.items():
            count = chunks[0].get("chunkCount")
            indices = [c.get("chunkIndex") for c in chunks]
            complete = (
                key[2] is not None
                and type(count) is int
                and count > 0
                and all(c.get("chunkCount") == count for c in chunks)
                and all(type(i) is int for i in indices)
                and len(indices) == count
                and set(indices) == set(range(count))
            )
            label = (
                "All chunks captured"
                if complete
                else "⚠ Incomplete or inconsistent chunks"
            )
            parts.append(
                "<details><summary>Snapshot "
                + evidence_value(key[2])
                + " · "
                + label
                + "</summary>"
            )
            contributors = [
                c for chunk in chunks for c in chunk.get("contributors", [])
            ]
            if any(c.get("complete") is not True for c in contributors):
                parts.append(
                    "<p>⚠ Contributor evidence is incomplete or completeness is unavailable.</p>"
                )
            for contributor in contributors:
                parts.append(
                    "<details><summary>"
                    + evidence_value(contributor.get("name", "Unnamed contributor"))
                    + "</summary>"
                    + render_record(contributor)
                    + "</details>"
                )
            parts.append(
                "<details><summary>Original snapshot records</summary>"
                + render_record(chunks)
                + "</details></details>"
            )
        parts.append("</details>")
    parts.append("</details>")
    return "".join(parts)


def render_log(lines, effpretty):
    styles = {
        "STEP": "attempt",
        "CMD": "attempt",
        "LOC": "attempt",
        "OK": "success",
        "ERR": "failure",
        "WARN": "warning",
        "SKIP": "warning",
    }
    rendered = []
    for line in "\n".join(lines).splitlines():
        match = effpretty.STRUCT_RE.match(line)
        state = styles.get(match[2], "neutral") if match else "neutral"
        rendered.append(f'<span class="log-line {state}">{escape(line)}</span>')
    return "\n".join(rendered)


def split_screen_dumps(lines):
    names = {
        "compose": "Compose",
        "espresso": "Espresso",
        "uiautomator": "UIAutomator",
        "windows": "Windows / focus",
        "all": "Screenshot / combined capture",
    }
    sections = []
    current = None
    for line in lines:
        if line.startswith("EFF_SCREEN_DUMP:BEGIN"):
            label = line.removeprefix("EFF_SCREEN_DUMP:BEGIN").strip()
            marker = re.match(r"\[([^]]+)\]\s*(.*)", label)
            kind, label = marker.groups() if marker else ("compose", label)
            current = {"name": names.get(kind, kind), "label": label, "lines": []}
            sections.append(current)
        if current is None:
            current = {"name": "Other dump diagnostics", "label": "", "lines": []}
            sections.append(current)
        current["lines"].append(line)
        if line == "EFF_SCREEN_DUMP:END":
            current = None
    return sections


def short_test_name(name):
    match = re.fullmatch(r"(.+)\(([^()]*)\)", name)
    if match:
        return match[1]
    return name


def failure_reason(attempt):
    if attempt["exception"]:
        return "Exception", attempt["exception"][0]
    if attempt["status"] == "INCOMPLETE":
        return (
            "Report observation",
            "Test started but no runner completion was recorded.",
        )
    for line in reversed(attempt["lines"]):
        if re.match(r"\s*\[ERR\]", line) or line.startswith("‼ CRASH"):
            return "Recorded log", line.strip()
    return "Report observation", "No failure message was recorded."


def render_run_context(artifacts):
    matrix_file = next(
        (
            p
            for p in (
                artifacts / "matrix_ids.json",
                artifacts.parent / "matrix_ids.json",
            )
            if p.is_file()
        ),
        None,
    )
    if matrix_file is None:
        return f"<p>Results: {escape(artifacts.name)}</p>"
    try:
        matrices = json.loads(matrix_file.read_text()).values()
    except (OSError, ValueError, AttributeError):
        return "<p>Run metadata could not be read from matrix_ids.json.</p>"
    rows = []
    for matrix in matrices:
        details = matrix.get("clientDetails", {})
        revision = details.get("geckoRev", "")
        repo = details.get("matrixLabel", "")
        devices = ", ".join(axis.get("device", "") for axis in matrix.get("axes", []))
        rows.append(
            f"<p>Matrix: {escape(matrix.get('matrixId', 'Unknown'))} · Device: {escape(devices or 'Unknown')}</p>"
        )
        if revision:
            rows.append(f"<p>Revision: <code>{escape(revision)}</code></p>")
        links = []
        if revision and repo:
            url = f"https://treeherder.mozilla.org/jobs?repo={quote(repo, safe='')}&revision={quote(revision, safe='')}"
            links.append(f'<a href="{escape(url, quote=True)}">Treeherder run</a>')
        url = matrix.get("webLink", "")
        if url.startswith("https://console.firebase.google.com/"):
            links.append(f'<a href="{escape(url, quote=True)}">Firebase matrix</a>')
        if links:
            rows.append("<p>" + " · ".join(links) + "</p>")
    return "".join(rows)


def render_attempt_table(indexed_attempts, artifacts, include_reason=False):
    parts = [
        '<div class="table-scroll"><table><thead><tr><th scope="col">Test</th><th scope="col">Outcome</th><th scope="col">Execution</th>'
    ]
    if include_reason:
        parts.append('<th scope="col">Failure evidence</th>')
    parts.append("</tr></thead><tbody>")
    labels = {
        "FAIL": "✖ Failed",
        "CRASH": "‼ Crash",
        "INCOMPLETE": "? Incomplete",
        "PASS": "✔ Passed",
        "SKIP": "⊘ Skipped",
    }
    for index, attempt in indexed_attempts:
        parts.append(
            f'<tr><th scope="row"><a href="#attempt-{index}">{escape(short_test_name(attempt["name"]))}</a></th>'
            f"<td>{labels[attempt['status']]}</td><td>{escape(str(attempt['source'].parent.relative_to(artifacts)))}</td>"
        )
        if include_reason:
            origin, reason = failure_reason(attempt)
            parts.append(
                f"<td><small>{escape(origin)}</small><br>{escape(reason)}</td>"
            )
        parts.append("</tr>")
    parts.append("</tbody></table></div>")
    return "".join(parts)


def render_expected_check(label, failed_checks):
    capture_label = label.partition(" — ")[2]
    matches = [
        e for e in failed_checks if capture_label and e.get("dump") == capture_label
    ]
    if len(matches) != 1:
        return "<p>Failed selector unavailable: no unique failed check matches this capture label.</p>"
    event = matches[0]
    parts = [
        "<p>Recorded failed check · matched by capture label, not inferred from the selected element.</p>"
    ]
    for style, heading, fields in (
        (
            "attempt",
            "Expected selector",
            (
                ("selector", "Target"),
                ("strategy", "Strategy"),
                ("value", "Value"),
                ("expectation", "Expected condition"),
            ),
        ),
        ("failure", "Recorded observation", (("lastObservation", "Last observation"),)),
    ):
        parts.append(
            f'<div class="selector-card {style}"><strong>{heading}</strong><dl>'
        )
        for key, title in fields:
            parts.append(
                f"<dt><strong>{title}</strong></dt><dd><code>{evidence_value(event.get(key, 'Unavailable'))}</code></dd>"
            )
        parts.append("</dl></div>")
    return "".join(parts)


def render_capture(screenshot, label, capture_id, failed_checks=()):
    png = screenshot.read_bytes()
    encoded = base64.b64encode(png).decode("ascii")
    image = (
        f'<img width="360" alt="{escape(label, quote=True)}" '
        f'src="data:image/png;base64,{encoded}">'
    )
    fallback = f"<figure>{image}<figcaption>{escape(label)}</figcaption></figure>"
    metadata = screenshot.with_suffix(".json")
    if not metadata.is_file():
        return (
            fallback
            + "<p>Element inspector unavailable: no matching element capture.</p>"
        )
    try:
        spec = importlib.util.spec_from_file_location("effview", EFFVIEW)
        effview = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(effview)
        original = json.loads(metadata.read_text())
        if original.get("screenshot") != screenshot.name:
            raise ValueError("Screenshot name does not match element capture")
        analysis = effview.analyze(metadata)
        width, height = analysis["screen"]["width"], analysis["screen"]["height"]
        if png[:8] != b"\x89PNG\r\n\x1a\n" or (width, height) != struct.unpack(
            ">II", png[16:24]
        ):
            raise ValueError("Screenshot dimensions do not match element capture")
        if width <= 0 or height <= 0:
            raise ValueError("Invalid capture dimensions")
        groups = analysis["groups"]
        if not groups:
            return (
                fallback
                + "<p>No inspectable elements were captured. This does not prove that the screen had no elements.</p>"
            )
        boxes = []
        entries = []
        for group in sorted(
            groups,
            key=lambda g: (
                (g["bounds"][2] - g["bounds"][0]) * (g["bounds"][3] - g["bounds"][1])
            ),
            reverse=True,
        ):
            left, top, right, bottom = group["bounds"]
            if not all(
                isinstance(n, (int, float)) and abs(n) < 100000
                for n in (left, top, right, bottom)
            ):
                raise ValueError("Invalid element bounds")
            if right <= left or bottom <= top:
                continue
            target = f"{capture_id}-group-{group['id']}"
            selectors = group["selectors"]
            title = str(selectors[0].get("value") or "Unlabeled element")
            boxes.append(
                f'<a href="#{target}" class="element-box" aria-label="{escape(title, quote=True)}">'
                f'<title>{escape(title)}</title><rect x="{left}" y="{top}" width="{right - left}" height="{bottom - top}" vector-effect="non-scaling-stroke"/></a>'
            )
            entries.append(
                f'<details id="{target}"><summary>{escape(title)}</summary><ol class="selector-cards">'
            )
            for selector in selectors:
                layer = selector.get("layer")
                layer_class = (
                    layer
                    if layer in {"compose", "espresso", "uiautomator"}
                    else "unknown"
                )
                layer_name = {
                    "compose": "Compose",
                    "espresso": "Espresso",
                    "uiautomator": "UIAutomator",
                }.get(layer, "Unknown layer")
                entries.append(
                    f'<li class="selector-card {layer_class}"><strong>{layer_name}</strong>'
                    "<p><strong>Locator strategy</strong><br><code>"
                    + evidence_value(selector.get("strategy"))
                    + '</code></p><strong>Locator value</strong><pre tabindex="0" aria-label="Locator value"><code>'
                    + evidence_value(selector.get("value"))
                    + "</code></pre></li>"
                )
            entries.append("</ol></details>")
        return (
            f'<figure class="element-inspector"><figcaption>{escape(label)}</figcaption>'
            '<div class="inspector-prompt"><strong>Inspect element selectors</strong>'
            "<p>Select an outlined element in the screenshot to see its selector data.</p></div>"
            '<div class="inspector-workspace"><div class="inspector-screen">'
            f'<input type="checkbox" id="{capture_id}-outlines" checked><label for="{capture_id}-outlines"><strong> Show element outlines</strong></label>'
            f'<svg viewBox="0 0 {width} {height}" aria-label="Screenshot with inspectable elements">'
            f'<image width="{width}" height="{height}" href="data:image/png;base64,{encoded}"/>'
            + "".join(boxes)
            + '</svg></div><div class="inspector-comparison" tabindex="0" aria-label="Expected and captured selectors">'
            + "<h3>Expected by the failed check</h3>"
            + render_expected_check(label, failed_checks)
            + '<h3>Selected in the screenshot</h3><div class="selected-element" aria-live="polite">'
            + "<p>Select an outlined element to compare its captured selectors. Your selection is not an automatic match to the failed target.</p></div></div></div>"
            + "<p>effview · Select an outline or expand an element below. Selectors are ranked by effview preference. "
            "Layers are captured sequentially; missing elements may reflect an unavailable layer or a changing screen.</p>"
            + f'<details class="element-list"><summary>Captured elements ({len(boxes)})</summary>'
            + "".join(entries)
            + "</details></figure>"
        )
    except (
        OSError,
        ValueError,
        KeyError,
        TypeError,
        IndexError,
        AttributeError,
        struct.error,
    ) as error:
        logging.warning("Element inspector unavailable for %s: %s", screenshot, error)
        return (
            fallback
            + "<p>Element inspector unavailable: invalid or mismatched element capture.</p>"
        )


def generate_report(artifacts, output, warnings=()):
    effpretty = load_effpretty()
    attempts = []
    logcats = sorted(
        path
        for name in ("logcat", "logcat.txt")
        for path in artifacts.rglob(name)
        if path.is_file()
    )
    warnings = list(warnings)
    if not logcats:
        warnings.append(
            f"No logcat or logcat.txt files found under {artifacts}; no test logs could be parsed"
        )
    for logcat in logcats:
        parsed = read_attempts(logcat, effpretty)
        logging.info(
            "Parsed %s: %d test attempts",
            logcat,
            sum(a["status"] != "DIAGNOSTIC" for a in parsed),
        )
        attempts.extend(parsed)
    if logcats and not any(a["status"] != "DIAGNOSTIC" for a in attempts):
        warnings.append("Logcat files were found but no test attempts were recognized")
    counts = Counter(a["status"] for a in attempts if a["status"] != "DIAGNOSTIC")
    priority = {
        "FAIL": 0,
        "CRASH": 0,
        "INCOMPLETE": 1,
        "PASS": 2,
        "SKIP": 3,
        "DIAGNOSTIC": 4,
    }
    attempts.sort(key=lambda a: priority[a["status"]])
    parts = [
        '<!doctype html><html lang="en"><meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        "<title>Efficiency test report</title>",
        """<style>
body { margin: 1rem; overflow-wrap: anywhere; font-family: system-ui, sans-serif; }
.attempt-content { display: grid; gap: 1rem; align-items: start; }
.attempt-log { min-inline-size: 0; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; max-block-size: 75vh; overflow: auto; }
.structured-log { white-space: pre; overflow-wrap: normal; overflow-x: scroll; line-height: 1.65; tab-size: 4; }
.log-line { padding-inline: 0.25em; box-decoration-break: clone; }
.attempt { color: #654d00; background-color: #fff3bf; }
.success { color: #005a40; background-color: #e2f4e9; }
.failure { color: #882612; background-color: #ffe9e2; font-weight: bold; }
.warning { color: #654d00; background-color: #fff3bf; }
.table-scroll { overflow-x: auto; }
table { inline-size: 100%; min-inline-size: 48rem; border-collapse: collapse; margin-block: 1rem; }
th:first-child, td:nth-child(2), th:nth-child(2), td:nth-child(3), th:nth-child(3) {
  white-space: nowrap;
  overflow-wrap: normal;
}
td:last-child { min-inline-size: 24rem; }
th, td { text-align: start; vertical-align: top; padding: 0.75rem; border-block-end: 1px solid; }
.run-counts { display: flex; flex-wrap: wrap; gap: 1rem; padding: 0; list-style: none; }
.run-counts > li { padding: 0.5rem; }
section { margin-block-start: 2rem; }
.legend { display: flex; flex-wrap: wrap; gap: 1rem; }
@media (forced-colors: active) {
  .log-line, .legend > span { color: CanvasText; background-color: Canvas; }
}
figure { margin: 0 0 1rem; }
.inspector-prompt { border: 2px solid; padding: 0.75rem; margin-block: 0.75rem; }
.inspector-prompt > strong { font-size: 1.15em; }
.inspector-prompt > p { margin-block: 0.5rem 0; }
.element-inspector svg { display: block; inline-size: 100%; max-block-size: 65vh; }
.inspector-workspace { display: grid; gap: 1rem; align-items: start; }
.inspector-screen, .inspector-comparison { min-inline-size: 0; }
.inspector-comparison { max-block-size: 65vh; overflow: auto; border: 1px solid; padding: 0.75rem; }
.inspector-comparison h3 { margin-block: 0 0.75rem; }
.inspector-comparison dd { margin-inline-start: 0; margin-block-end: 0.5rem; }
@media (min-width: 80rem) {
  .inspector-workspace { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
}
.element-box { display: none; }
.inspector-screen > input:checked ~ svg .element-box { display: inline; }
.element-box rect { fill: transparent; stroke: black; stroke-width: 1; }
.element-box:hover rect, .element-box:focus rect, .element-box.selected rect { stroke-width: 4; stroke-dasharray: 6 3; }
.element-list { max-block-size: 25rem; overflow: auto; }
.element-list details { margin-block: 0.5rem; }
.selector-cards { list-style: none; padding: 0; }
.selector-card { border: 2px solid; border-inline-start-width: 6px; padding: 0.75rem; margin-block: 0.75rem; }
.selector-card.compose { color: #173d68; background-color: #edf5ff; }
.selector-card.espresso { color: #553078; background-color: #f6efff; }
.selector-card.uiautomator { color: #683b10; background-color: #fff3e5; }
.selector-card pre { white-space: pre; overflow-wrap: normal; margin-block: 0.5rem 0; }
.selector-card p { margin-block: 0.75rem; }
@media (forced-colors: active) {
  .selector-card:is(.compose, .espresso, .uiautomator, .unknown, .attempt, .failure) { color: CanvasText; background-color: Canvas; border-color: CanvasText; }
}
@media (forced-colors: active) {
  .element-box rect { stroke: Highlight; }
}
figure img { max-inline-size: 100%; block-size: auto; }
@media (min-width: 60rem) {
  .with-screenshots { grid-template-columns: minmax(0, 1fr) 22.5rem; }
}
@media (min-width: 80rem) {
  .with-screenshots { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
}
@media print {
  pre { max-block-size: none; overflow: visible; }
}
</style><body><main>""",
        "<h1>Efficiency test results</h1>",
        render_run_context(artifacts),
        '<ul class="run-counts" aria-label="Attempt outcomes">',
    ]
    for status, label, style in (
        ("FAIL", "✖ Failed", "failure"),
        ("CRASH", "‼ Crashed", "failure"),
        ("INCOMPLETE", "? Incomplete", "warning"),
        ("PASS", "✔ Passed", "success"),
        ("SKIP", "⊘ Skipped", "warning"),
    ):
        parts.append(
            f'<li class="{style}" aria-label="{status}: {counts[status]}"><strong>{counts[status]}</strong> {label}</li>'
        )
    tests = [(i, a) for i, a in enumerate(attempts) if a["status"] != "DIAGNOSTIC"]
    parts.append(
        f"</ul><p>{len({a['name'] for _, a in tests})} unique test names · {len(tests)} attempts. Device executions and retries count separately.</p>"
    )
    if not attempts:
        parts.append(
            "<p>No test logs were available. Check the job log and Firebase results.</p>"
        )
    for warning in warnings:
        parts.append(
            f"<p><strong>Artifact collection warning:</strong> {escape(warning)}</p>"
        )
    failures = [
        (i, a) for i, a in tests if a["status"] in {"FAIL", "CRASH", "INCOMPLETE"}
    ]
    parts.append("<h2>Needs attention</h2>")
    if failures:
        parts.append(render_attempt_table(failures, artifacts, include_reason=True))
    elif tests:
        parts.append("<p>No failed or incomplete attempts were recorded.</p>")
    parts.append(f"<details><summary>All tests ({len(tests)} attempts)</summary>")
    parts.append(render_attempt_table(tests, artifacts))
    parts.append(
        "</details><details><summary>Reading this report</summary>"
        '<p class="legend"><span class="attempt">➤ Attempt / verification</span>'
        '<span class="success">✔ Success</span><span class="failure">✖ Failure</span>'
        '<span class="warning">⚠ Warning / skipped</span></p>'
        "<p>Logs are rendered by effpretty. Indentation shows nested operations; "
        "consecutive attempts or outcomes can be normal. Failure evidence quotes the "
        "first exception line, or the last recorded error when no exception is available. "
        "Report observations describe missing evidence, not an inferred root cause.</p></details>"
    )
    for index, attempt in enumerate(attempts):
        failed = attempt["status"] in {"FAIL", "CRASH", "INCOMPLETE"}
        raw_log = quote(os.path.relpath(attempt["source"], output.parent))
        parts.append(
            f'<section id="attempt-{index}"><h2>{attempt["status"]} — '
            f"{escape(short_test_name(attempt['name']))}</h2><p><code>{escape(attempt['name'])}</code></p><p>Source: "
            f"{escape(str(attempt['source'].relative_to(artifacts)))}</p>"
            f'<p><a href="{raw_log}">Full logcat</a></p>'
        )
        if attempt["status"] != "DIAGNOSTIC":
            parts.append(render_evidence_summary(attempt))
        images = []
        if attempt["exception"]:
            parts.append(f"<p><strong>{escape(attempt['exception'][0])}</strong></p>")
        for name, label in attempt["screenshots"]:
            candidates = list(attempt["source"].parent.rglob(name))
            if len(candidates) == 1:
                images.append(
                    render_capture(
                        candidates[0],
                        label,
                        f"capture-{index}-{len(images)}",
                        attempt["failed_checks"],
                    )
                )
            else:
                images.append(f"<p>Screenshot unavailable: {escape(name)}</p>")
        if failed and not images:
            parts.append(
                "<p>No screenshot was recorded for this attempt. A setup failure, "
                "process crash, or leak assertion may have no screen capture.</p>"
            )
        layout_class = (
            "attempt-content with-screenshots" if images else "attempt-content"
        )
        parts.append(f'<div class="{layout_class}"><div class="attempt-log">')
        parts.append(render_state_evidence(attempt))
        open_attr = " open" if failed else ""
        parts.append(
            f'<details{open_attr}><summary>Structured log</summary><pre class="structured-log" tabindex="0" aria-label="Structured log">'
        )
        parts.append(render_log(attempt["lines"], effpretty))
        parts.append("</pre></details>")
        if attempt["screen_dumps"]:
            count = len(attempt["screen_dumps"])
            parts.append(f"<details><summary>Screen dumps ({count} lines)</summary>")
            for dump in split_screen_dumps(attempt["screen_dumps"]):
                name = escape(dump["name"])
                parts.append(
                    f"<details><summary>{name} ({len(dump['lines'])} lines)</summary>"
                    f"<p>{escape(dump['label'])}</p>"
                    f'<pre tabindex="0" aria-label="{escape(dump["name"], quote=True)} dump">'
                )
                parts.append(escape("\n".join(dump["lines"])))
                parts.append("</pre></details>")
            parts.append("</details>")
        if attempt["exception"]:
            parts.append("<details><summary>Full exception stack trace</summary><pre>")
            parts.append(escape("\n".join(attempt["exception"])))
            parts.append("</pre></details>")
        parts.append("</div>")
        if images:
            parts.append('<aside aria-label="Failure screenshots">')
            parts.append(images[0])
            if len(images) > 1:
                parts.append(
                    f"<details><summary>Additional captures ({len(images) - 1})</summary>"
                )
                parts.extend(images[1:])
                parts.append("</details>")
            parts.append("</aside>")
        parts.append("</div></section>")
    parts.append("""</main><script>
document.querySelectorAll('.element-box').forEach(box => {
  box.addEventListener('click', event => {
    event.preventDefault();
    const figure = box.closest('figure');
    const target = document.getElementById(box.getAttribute('href').slice(1));
    figure.querySelectorAll('.selected').forEach(item => item.classList.remove('selected'));

    box.classList.add('selected');
    const panel = figure.querySelector('.selected-element');
    panel.replaceChildren(target.querySelector('.selector-cards').cloneNode(true));
  });
});
</script></body></html>""")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text("\n".join(parts), encoding="utf-8")
    logging.info(
        "Efficiency report summary: %d logcat files, %d test attempts, %d screenshot references, %d warnings; outcomes=%s",
        len(logcats),
        sum(counts.values()),
        sum(len(a["screenshots"]) for a in attempts),
        len(warnings),
        dict(counts),
    )
    for warning in warnings:
        logging.warning("Efficiency report: %s", warning)


def main():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    parser = argparse.ArgumentParser(
        description="Publish effpretty logs and failure screenshots."
    )
    parser.add_argument("--results", type=Path, required=True)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--fetch", action="store_true")
    args = parser.parse_args()
    artifacts = args.results
    warnings = []
    if args.fetch:
        artifacts = args.results / "efficiency"
        try:
            warnings = fetch_artifacts(args.results, artifacts)
        except (OSError, ValueError) as error:
            warnings.append(str(error))
    output = args.output or args.results.parent / "HtmlEfficiencyReport.html"
    generate_report(artifacts, output, warnings)
    print(f"Efficiency report: {output}")


if __name__ == "__main__":
    main()
