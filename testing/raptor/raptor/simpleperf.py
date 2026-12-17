# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""
Module to handle Simpleperf profiling.
"""

import json
import os
import shutil
import subprocess
import zipfile
from pathlib import Path

from cmdline import CHROMIUM_RELEASE_ANDROID
from logger.logger import RaptorLogger
from raptor_profiling import RaptorProfiling

LOG = RaptorLogger(component="raptor-simpleperf")


def add_speedometer_chrome_markers(profile, trace):
    """Join Chrome's monotonic UserTiming events to the sampled renderer thread."""
    meta = profile["meta"]
    origin_ns = meta.get("startTimeAsClockMonotonicNanosecondsSinceBoot")
    if origin_ns is None:
        return 0

    threads = {}
    for thread in profile["threads"]:
        samples = thread["samples"]
        if not samples["length"]:
            continue
        if "timeDeltas" in samples:
            first, last = samples["timeDeltas"][0], sum(samples["timeDeltas"])
        else:
            first, last = samples["time"][0], samples["time"][-1]
        threads[(str(thread["pid"]), str(thread["tid"]))] = (thread, first, last)

    strings = profile["shared"]["stringArray"]
    string_indices = {s: i for i, s in enumerate(strings)}
    category = next(
        (i for i, c in enumerate(meta["categories"]) if c["name"] == "Other"), 0
    )
    pending = {}
    changed = set()
    suites = 0
    for event in trace.get("traceEvents", []):
        if "blink.user_timing" not in event.get("cat", "").split(","):
            continue
        name = event.get("name", "")
        if not (
            name.startswith(("suite-", "iteration-"))
            or name.endswith(("-sync", "-async"))
        ):
            continue
        key = (str(event.get("pid")), str(event.get("tid")))
        if key not in threads or "ts" not in event:
            continue
        thread, first, last = threads[key]
        start = (event["ts"] * 1000 - origin_ns) / 1_000_000
        phase = event["ph"]
        if phase == "X":
            end = start + event["dur"] / 1000
        elif phase in ("b", "e"):
            event_id = json.dumps(event.get("id2", event.get("id")), sort_keys=True)
            event_key = (key, name, event_id)
            if phase == "b":
                pending[event_key] = start
                continue
            start, end = pending.pop(event_key, None), start
        else:
            continue
        if start is None or start >= end or end <= first or start >= last:
            continue

        for label in ("UserTiming", name):
            if label not in string_indices:
                string_indices[label] = len(strings)
                strings.append(label)
        marker = {
            "name": string_indices["UserTiming"],
            "startTime": start,
            "endTime": end,
            "phase": 1,
            "category": category,
            "data": {
                "type": "UserTiming",
                "entryType": "measure",
                "name": string_indices[name],
            },
        }
        markers = thread["markers"]
        for column in markers:
            if column != "length":
                markers[column].append(marker.get(column))
        markers["length"] += 1
        changed.add(key)
        if name.startswith("suite-") and not name.endswith("-prepare"):
            suites += 1

    schemas = meta.setdefault("markerSchema", [])
    if changed and not any(schema["name"] == "UserTiming" for schema in schemas):
        schemas.append({
            "name": "UserTiming",
            "display": ["marker-chart", "marker-table"],
            "chartLabel": "{marker.data.name}",
            "fields": [{"key": "name", "label": "Name", "format": "unique-string"}],
        })
    for key in changed:
        markers = threads[key][0]["markers"]
        order = sorted(
            range(markers["length"]),
            key=lambda i: (
                markers["startTime"][i]
                if markers["startTime"][i] is not None
                else markers["endTime"][i]
            ),
        )
        for column in markers:
            if column != "length":
                markers[column] = [markers[column][i] for i in order]
    return suites


class SimpleperfProfile(RaptorProfiling):
    """
    Handle Simpleperf profiling.

    This allows us to process Simpleperf profiles in Raptor.
    """

    def __init__(self, upload_dir, raptor_config, test_config):
        super().__init__(upload_dir, raptor_config, test_config)

        self.upload_dir = Path(upload_dir)

        self.breakpad_symbol_dir = None
        self.chromium_symbol_dir = None
        self.samply_path = None

        if "MOZ_AUTOMATION" in os.environ:
            moz_fetch = Path(os.environ["MOZ_FETCHES_DIR"])
            if self.raptor_config.get("app") == CHROMIUM_RELEASE_ANDROID:
                self.chromium_symbol_dir = moz_fetch / "lib.unstripped"
            else:
                self.breakpad_symbol_dir = moz_fetch / "target.crashreporter-symbols"
            self.samply_path = moz_fetch / "samply" / "samply"

        self.dest_dir = (
            self.upload_dir
            / "browsertime-results"
            / self.test_config.get("name", "simpleperf")
        )

    def symbolicate(self):
        symbol_dir = self.chromium_symbol_dir or self.breakpad_symbol_dir
        if not symbol_dir:
            LOG.info("symbols directory not set, skipping symbolication")
            return

        if not self.samply_path:
            LOG.info("samply not set, skipping symbolication")
            return

        if not self.samply_path.exists():
            LOG.info("samply not found, skipping symbolication")
            return

        if self.breakpad_symbol_dir and "MOZ_AUTOMATION" in os.environ:
            symbol_zip = Path(f"{self.breakpad_symbol_dir}.zip")
            if symbol_zip.exists():
                with zipfile.ZipFile(symbol_zip, "r") as zipf:
                    zipf.extractall(self.breakpad_symbol_dir)

        if not symbol_dir.is_dir():
            LOG.info("symbols directory not found, skipping symbolication")
            return

        if self.chromium_symbol_dir:
            symbol_args = ["--symbol-dir", str(symbol_dir)]
        else:
            symbol_args = [
                "--breakpad-symbol-dir",
                str(symbol_dir),
                "--breakpad-symbol-server",
                "https://symbols.mozilla.org/",
            ]

        # Find all perf.data files
        perf_files = list(self.dest_dir.rglob("perf.data"))

        if not perf_files:
            LOG.error(f"perf.data not found at {self.dest_dir}, skipping symbolication")
            return

        if "MOZ_AUTOMATION" in os.environ:
            profile_archive = Path(
                self.upload_dir, f"profile_{self.test_config['name']}.zip"
            )

            try:
                mode = zipfile.ZIP_DEFLATED
            except NameError:
                mode = zipfile.ZIP_STORED

        for perf_file in perf_files:
            profile = perf_file.parent / f"{perf_file.parent.name}.json"

            try:
                result = subprocess.run(
                    [
                        str(self.samply_path),
                        "import",
                        str(perf_file),
                        "--save-only",
                        "-o",
                        str(profile),
                        "--presymbolicate",
                        *symbol_args,
                        "--aux-file-dir",
                        str(perf_file.parent),
                        "--name",
                        self.raptor_config.get("binary", "org.mozilla.fenix"),
                    ],
                    check=False,
                    capture_output=True,
                    text=True,
                )
                for line in result.stdout.splitlines():
                    LOG.info(f"samply stdout: {line}")
                for line in result.stderr.splitlines():
                    LOG.info(f"samply stderr: {line}")
                if result.returncode != 0:
                    LOG.error(f"samply exited with code {result.returncode}")
                if not profile.exists():
                    LOG.error(f"samply did not produce a profile at {profile}")
                else:
                    if self.chromium_symbol_dir:
                        self._merge_chromium_trace(profile)
                    LOG.info(
                        f"Profile converted: {profile} ({profile.stat().st_size} bytes)"
                    )

                    if "MOZ_AUTOMATION" in os.environ:
                        with zipfile.ZipFile(profile_archive, "a", mode) as zipf:
                            path_in_zip = f"simpleperf/{profile.name}"
                            LOG.info(
                                f"Adding {profile.name} to {profile_archive} as {path_in_zip}"
                            )
                            zipf.write(profile, arcname=path_in_zip)
                            profile.unlink(missing_ok=True)
            finally:
                perf_file.unlink(missing_ok=True)
                if perf_file.parent.exists():
                    for marker in perf_file.parent.glob("marker-*.txt"):
                        marker.unlink(missing_ok=True)
                    for jitdump in perf_file.parent.rglob("jit-*.dump"):
                        jitdump.unlink(missing_ok=True)

        if "MOZ_AUTOMATION" in os.environ:
            if profile_archive and profile_archive.exists():
                LOG.info(
                    f"Profiles archived to: {profile_archive} ({profile_archive.stat().st_size} bytes)"
                )
            elif profile_archive:
                LOG.error(f"Failed to archive profiles to {profile_archive}")

    def _merge_chromium_trace(self, profile_path):
        trace_path = profile_path.with_name("chrome-user-timing.json")
        if not trace_path.is_file():
            LOG.error(f"Missing Chrome UserTiming trace for {profile_path.name}")
            return
        profile = self._open_profile_file(str(profile_path))
        trace = self._open_profile_file(str(trace_path))
        suites = add_speedometer_chrome_markers(profile, trace)
        if not suites:
            LOG.error(
                f"No Chrome suite measures overlap samples in {profile_path.name}"
            )
            return
        profile_path.write_text(
            json.dumps(profile, separators=(",", ":")), encoding="utf-8"
        )
        LOG.info(f"Matched {suites} Chrome suite measures in {profile_path.name}")

    def clean(self):
        if self.breakpad_symbol_dir and self.breakpad_symbol_dir.exists():
            shutil.rmtree(self.breakpad_symbol_dir)
        super().clean()
