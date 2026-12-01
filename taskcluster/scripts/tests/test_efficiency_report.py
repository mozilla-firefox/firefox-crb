# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import importlib.util
import json
import struct
import tempfile
import unittest
from contextlib import ExitStack
from html.parser import HTMLParser
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "efficiency_report", Path(__file__).with_name("generate-efficiency-report.py")
)
report = importlib.util.module_from_spec(spec)
spec.loader.exec_module(report)


def line(tag, text):
    return f"12-01 12:00:00.000 100 100 I {tag}: {text}\n"


class EfficiencyReportTest(unittest.TestCase):
    def test_expected_check_requires_unique_capture_label(self):
        check = {
            "dump": "verify failed: folder",
            "value": "<missing folder>",
            "strategy": "COMPOSE_BY_TEXT",
            "expectation": "present",
        }
        label = "[SHOT] eff-abcd.png — verify failed: folder"
        self.assertIn(
            "&lt;missing folder&gt;", report.render_expected_check(label, [check])
        )
        self.assertIn(
            "Failed selector unavailable",
            report.render_expected_check(label, [check, check]),
        )
        self.assertIn(
            "Failed selector unavailable",
            report.render_expected_check("[SHOT] eff-abcd.png — fallback", [check]),
        )

    def test_element_inspector_matches_capture_and_escapes_selector_values(self):
        with tempfile.TemporaryDirectory() as directory:
            screenshot = Path(directory) / "eff-abcd.png"
            screenshot.write_bytes(
                b"\x89PNG\r\n\x1a\n" + b"\0" * 8 + struct.pack(">II", 100, 200)
            )
            metadata = {
                "screenshot": screenshot.name,
                "screen": {"width": 100, "height": 200},
                "elements": [
                    {
                        "bounds": [1, 2, 30, 40],
                        "layer": "compose",
                        "strategy": "COMPOSE_BY_TAG",
                        "value": "<script>alert(1)</script>",
                    }
                ],
            }
            screenshot.with_suffix(".json").write_text(json.dumps(metadata))
            html = report.render_capture(screenshot, "failure", "capture-1")
            self.assertIn('viewBox="0 0 100 200"', html)
            self.assertIn('href="#capture-1-group-0"', html)
            self.assertIn('id="capture-1-group-0"', html)
            self.assertIn("COMPOSE_BY_TAG", html)
            self.assertIn("&lt;script&gt;", html)
            self.assertNotIn("<script>", html)
            metadata["screenshot"] = "different.png"
            screenshot.with_suffix(".json").write_text(json.dumps(metadata))
            html = report.render_capture(screenshot, "failure", "capture-1")
            self.assertIn("mismatched element capture", html)
            self.assertIn("<img", html)
            self.assertNotIn("<svg", html)
            screenshot.with_suffix(".json").unlink()
            self.assertIn(
                "no matching element capture",
                report.render_capture(screenshot, "failure", "capture-1"),
            )

    def test_state_evidence_preserves_boundary_cleanup_and_attempt_separation(self):
        events = [
            {
                "type": "isolation",
                "phase": "dirtyBoundary",
                "verified": False,
                "violations": "bookmarks=1 <unsafe>",
            },
            {"type": "state", "phase": "afterCleanup", "bookmarks": 0},
            {
                "type": "attemptEnd",
                "bodyOutcome": "FAIL",
                "cleanupOutcome": "VERIFIED",
                "complete": True,
            },
        ]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            logcat = root / "logcat"
            logcat.write_text(
                line("TestRunner", "started: failed(Test)")
                + "".join(line("EffJson", json.dumps(e)) for e in events)
                + line("TestRunner", "failed: failed(Test)")
                + line("TestRunner", "started: next(Test)")
                + line("EffJson", "{truncated")
                + line("TestRunner", "finished: next(Test)")
            )
            attempts = report.read_attempts(logcat, report.load_effpretty())
            self.assertEqual(attempts[0]["evidence"], events)
            self.assertEqual(attempts[1]["evidence"], [])
            self.assertEqual(attempts[1]["evidence_errors"], 1)
            output = root / "report.html"
            report.generate_report(root, output)
            html = output.read_text()
            self.assertIn("Test body: FAIL · Cleanup: VERIFIED", html)
            self.assertIn("Recorded isolation boundary: dirtyBoundary", html)
            self.assertIn("bookmarks=1 &lt;unsafe&gt;", html)
            self.assertNotIn("<unsafe>", html)
            self.assertIn("afterCleanup is not the state at failure", html)
            self.assertIn("structured event records could not be decoded", html)
            self.assertIn("no finalization record was captured", html)

    def test_snapshot_chunks_do_not_hide_missing_or_duplicate_evidence(self):
        chunks = [
            {
                "type": "stateSnapshot",
                "phase": "end",
                "snapshotId": "1:1",
                "chunkCount": 2,
                "chunkIndex": i,
                "contributors": [
                    {"name": "bookmarks", "complete": True, "values": {"bookmarks": 1}}
                ],
            }
            for i in (1, 0)
        ]
        attempt = {"evidence": chunks, "evidence_errors": 0}
        self.assertIn("All chunks captured", report.render_state_evidence(attempt))
        attempt["evidence"] = chunks[:1]
        self.assertIn(
            "Incomplete or inconsistent chunks", report.render_state_evidence(attempt)
        )
        attempt["evidence"] = [chunks[0], chunks[0]]
        self.assertNotIn("All chunks captured", report.render_state_evidence(attempt))
        attempt["evidence"] = chunks
        chunks[0]["contributors"][0]["complete"] = False
        self.assertIn(
            "Contributor evidence is incomplete", report.render_state_evidence(attempt)
        )

    def test_colored_log_preserves_order_indentation_and_literal_markup(self):
        class TextCollector(HTMLParser):
            def __init__(self):
                super().__init__()
                self.text = []

            def handle_data(self, data):
                self.text.append(data)

        lines = [
            "[STEP] ➤ Navigate",
            "    [CMD] ➤ Verify <button> & text",
            "        [LOC] 🔎 Find control",
            "        [OK] ✔ Found",
            "    [ERR] ✖ Wrong state",
        ]
        html = report.render_log(lines, report.load_effpretty())
        parser = TextCollector()
        parser.feed(html)
        self.assertEqual("".join(parser.text), "\n".join(lines))
        self.assertEqual(html.count('class="log-line attempt"'), 3)
        self.assertIn('class="log-line success"', html)
        self.assertIn('class="log-line failure"', html)
        self.assertNotIn("<button>", html)

    def test_screen_dumps_are_collapsed_without_hiding_interleaved_events(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            logcat = root / "logcat.txt"
            logcat.write_text(
                line("TestRunner", "started: example(Test)")
                + line("EffScreenDump", "EFF_SCREEN_DUMP:BEGIN failure")
                + line("EffScreenDump", 'node text="<button>"')
                + line("Eff", "[ERR] Actual verification failure")
                + line("Eff", "[SHOT] eff-abcd.png — failure")
                + line("TestRunner", "failed: example(Test)")
            )
            attempt = report.read_attempts(logcat, report.load_effpretty())[0]
            self.assertEqual(len(attempt["screen_dumps"]), 2)
            self.assertNotIn("node text", "\n".join(attempt["lines"]))
            self.assertIn("Actual verification failure", "\n".join(attempt["lines"]))
            self.assertEqual(len(attempt["screenshots"]), 1)
            output = root / "report.html"
            report.generate_report(root, output)
            html = output.read_text()
            self.assertIn("<details><summary>Screen dumps (2 lines)</summary>", html)
            self.assertIn("&lt;button&gt;", html)
            self.assertNotIn("<button>", html)

    def test_dump_sections_preserve_repeated_and_incomplete_captures(self):
        lines = [
            "orphan diagnostic",
            "EFF_SCREEN_DUMP:BEGIN first capture",
            "compose node",
            "EFF_SCREEN_DUMP:END",
            "EFF_SCREEN_DUMP:BEGIN [espresso] first capture",
            "view node",
            "EFF_SCREEN_DUMP:END",
            "EFF_SCREEN_DUMP:BEGIN [uiautomator] first capture",
            "device node",
            "EFF_SCREEN_DUMP:BEGIN [espresso] second capture",
            "last view node",
        ]
        sections = report.split_screen_dumps(lines)
        self.assertEqual(
            [s["name"] for s in sections],
            [
                "Other dump diagnostics",
                "Compose",
                "Espresso",
                "UIAutomator",
                "Espresso",
            ],
        )
        self.assertEqual([line for s in sections for line in s["lines"]], lines)
        self.assertEqual(sections[-1]["label"], "second capture")

    def test_extensionless_firebase_logcat_renders_test_and_screenshot(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "logcat").write_text(
                line("TestRunner", "started: firebase(Test)")
                + line("Eff", "[ERR] Expected control missing")
                + line("Eff", "[SHOT] eff-abcd.png — failure")
                + line("TestRunner", "failed: firebase(Test)")
                + line("TestRunner", "finished: firebase(Test)")
            )
            (root / "eff-abcd.png").write_bytes(b"screenshot bytes")
            output = root / "report.html"
            report.generate_report(root, output)
            html = output.read_text()
            self.assertIn("FAIL: 1", html)
            self.assertIn("Expected control missing", html)
            self.assertIn("data:image/png;base64,", html)
            self.assertIn('href="logcat"', html)
            self.assertNotIn("No test logs were available", html)

    def test_failure_evidence_uses_recorded_exception_over_earlier_probe_error(self):
        attempt = {
            "status": "FAIL",
            "exception": ["java.lang.AssertionError: actual failure"],
            "lines": ["[ERR] expected initial page probe", "[ERR] last error"],
        }
        self.assertEqual(
            report.failure_reason(attempt), ("Exception", attempt["exception"][0])
        )
        attempt["exception"] = []
        self.assertEqual(
            report.failure_reason(attempt), ("Recorded log", "[ERR] last error")
        )
        attempt["status"] = "INCOMPLETE"
        self.assertEqual(report.failure_reason(attempt)[0], "Report observation")

    def test_runtime_info_is_not_a_crash_and_exception_is_separate(self):
        with tempfile.TemporaryDirectory() as directory:
            logcat = Path(directory) / "logcat.txt"
            logcat.write_text(
                line("TestRunner", "started: example(Test)")
                + line("AndroidRuntime", "Using default boot image")
                + line("TestRunner", "failed: example(Test)")
                + line("TestRunner", "----- begin exception -----")
                + line("TestRunner", "java.lang.AssertionError: expected control")
                + line("TestRunner", "\tat example(Test.kt:25)")
                + line("TestRunner", "----- end exception -----")
                + line("TestRunner", "finished: example(Test)")
                + line("AndroidRuntime", "VM exiting with result code 0.")
            )
            attempt = report.read_attempts(logcat, report.load_effpretty())[0]
            self.assertEqual(attempt["status"], "FAIL")
            self.assertEqual(len(attempt["exception"]), 2)
            self.assertNotIn("CRASH", "\n".join(attempt["lines"]))
            self.assertNotIn("AssertionError", "\n".join(attempt["lines"]))
            output = Path(directory) / "report.html"
            report.generate_report(Path(directory), output)
            self.assertIn("Full exception stack trace", output.read_text())
            self.assertIn(
                "<strong>java.lang.AssertionError: expected control</strong>",
                output.read_text(),
            )

    def test_runtime_error_keeps_incomplete_crash_visible(self):
        with tempfile.TemporaryDirectory() as directory:
            logcat = Path(directory) / "logcat.txt"
            logcat.write_text(
                line("TestRunner", "started: example(Test)")
                + line("AndroidRuntime", "FATAL EXCEPTION: main").replace(
                    " I AndroidRuntime", " E AndroidRuntime"
                )
            )
            attempt = report.read_attempts(logcat, report.load_effpretty())[0]
            self.assertEqual(attempt["status"], "CRASH")
            self.assertIn("FATAL EXCEPTION", "\n".join(attempt["lines"]))

    def test_report_runs_after_failure_without_changing_test_exit_code(self):
        spec = importlib.util.spec_from_file_location(
            "test_lab", Path(__file__).with_name("test-lab.py")
        )
        test_lab = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(test_lab)
        with ExitStack() as stack:
            stack.enter_context(patch.object(test_lab, "setup_environment"))
            stack.enter_context(
                patch.object(test_lab, "execute_tests", return_value=10)
            )
            stack.enter_context(patch.object(test_lab.os, "chmod"))
            run = stack.enter_context(
                patch.object(test_lab, "run_command", return_value=1)
            )
            stack.enter_context(
                patch.object(
                    test_lab.sys,
                    "argv",
                    [
                        "test-lab.py",
                        "fenix/arm-tae-tests.yml",
                        "app.apk",
                        "--apk_test",
                        "test.apk",
                    ],
                )
            )
            with self.assertRaises(SystemExit) as exit_result:
                test_lab.main()
        self.assertEqual(exit_result.exception.code, 10)
        self.assertTrue(
            any(
                "generate-efficiency-report.py" in " ".join(call.args[0])
                for call in run.call_args_list
            )
        )

    def test_attempts_screenshots_and_escaping(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            failed = root / "matrix" / "device"
            retry = root / "matrix" / "device-rerun"
            failed.mkdir(parents=True)
            retry.mkdir(parents=True)
            screenshot = failed / "artifacts/sdcard/Download/efficiency/eff-abcd.png"
            screenshot.parent.mkdir(parents=True)
            screenshot.write_bytes(b"screenshot bytes")
            screenshot.with_name("eff-dcba.png").write_bytes(b"fallback screenshot")
            (failed / "logcat.txt").write_text(
                line("TestRunner", "started: example(Test)")
                + line("Eff", "[CMD] click <script>alert(1)</script>")
                + line("EffJson", '{"event":"hidden duplicate"}')
                + line("Unrelated", "unrelated noise")
                + line("Eff", "[SHOT] eff-abcd.png — failure")
                + line("Eff", "[SHOT] eff-dcba.png — fallback")
                + line("TestRunner", "failed: example(Test)")
                + line("TestRunner", "finished: example(Test)")
            )
            (retry / "logcat.txt").write_text(
                line("TestRunner", "started: example(Test)")
                + line("Eff", "[OK] passed")
                + line("TestRunner", "finished: example(Test)")
            )
            output = root / "report.html"
            report.generate_report(root, output)
            html = output.read_text()
            self.assertIn("FAIL: 1", html)
            self.assertIn("PASS: 1", html)
            self.assertIn("data:image/png;base64,", html)
            self.assertIn("&lt;script&gt;", html)
            self.assertNotIn("<script>alert(1)</script>", html)
            self.assertNotIn("hidden duplicate", html)
            self.assertNotIn("unrelated noise", html)
            self.assertEqual(html.count("<figure>"), 2)
            self.assertIn("<details><summary>Additional captures (1)</summary>", html)
            self.assertLess(html.index("<h2>FAIL"), html.index("<h2>PASS"))

    def test_incomplete_attempt_and_missing_screenshot(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "logcat.txt").write_text(
                line("TestRunner", "started: interrupted(Test)")
                + line("Eff", "[SHOT] eff-abcd.png — failure")
            )
            output = root / "report.html"
            report.generate_report(root, output)
            html = output.read_text()
            self.assertIn("INCOMPLETE: 1", html)
            self.assertIn("Screenshot unavailable", html)
            self.assertIn('aria-label="PASS: 0"', html)

    def test_empty_results_still_produce_report(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            output = root / "report.html"
            report.generate_report(root, output, ["Download failed <403>"])
            self.assertIn("No test logs were available", output.read_text())
            self.assertIn("No logcat or logcat.txt files found", output.read_text())
            self.assertIn("Download failed &lt;403&gt;", output.read_text())

    def test_fetch_preserves_matrix_and_execution_paths(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "matrix_ids.json").write_text(
                json.dumps({"a": {"gcsPath": "bucket/a"}, "b": {"gcsPath": "bucket/b"}})
            )
            copied = []

            def run(command, **kwargs):
                if command[2] == "ls":
                    prefix = command[3].split("**")[0]
                    path = (
                        "device/" + command[3].rsplit("/", 1)[-1]
                        if command[3].endswith(("logcat", "logcat.txt"))
                        else (
                            "device/artifacts/sdcard/Download/efficiency/eff-abcd"
                            + (".json" if command[3].endswith(".json") else ".png")
                        )
                    )
                    return SimpleNamespace(
                        returncode=0, stdout=prefix + path, stderr=""
                    )
                copied.append(Path(command[-1]).relative_to(root / "download"))
                return SimpleNamespace(returncode=0, stderr="")

            with patch.object(report.subprocess, "run", side_effect=run):
                self.assertEqual(report.fetch_artifacts(root, root / "download"), [])
            self.assertIn(Path("0/device/logcat.txt"), copied)
            self.assertIn(Path("1/device/logcat.txt"), copied)
            self.assertIn(Path("0/device/logcat"), copied)
            self.assertIn(Path("1/device/logcat"), copied)
            self.assertIn(
                Path("0/device/artifacts/sdcard/Download/efficiency/eff-abcd.json"),
                copied,
            )
            self.assertEqual(len(copied), 8)


if __name__ == "__main__":
    unittest.main()
