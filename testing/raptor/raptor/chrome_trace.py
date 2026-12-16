# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""
Module to handle chrom* profiling.
"""

import json
import os
import re
import zipfile
from pathlib import Path

import mozfile
from logger.logger import RaptorLogger

here = Path(__file__).resolve().parent
LOG = RaptorLogger(component="raptor-chrome-trace")
from raptor_profiling import RaptorProfiling, _profile_archive_paths


def format_chrome_js_names_for_source_lookup(profile):
    """Format V8 JIT locations for profiler-edit's JS source extraction."""
    shared = profile["shared"]
    strings = shared["stringArray"]
    indexes = {value: index for index, value in enumerate(strings)}
    functions = shared["funcTable"]
    pattern = re.compile(r"^(.*) ([a-zA-Z][a-zA-Z0-9+.-]*://.*:\d+:\d+)$")
    for index, flags in enumerate(functions["flags"]):
        if not flags & 1:  # FuncFlag.IsJS
            continue
        match = pattern.fullmatch(strings[functions["name"][index]])
        if match is None:
            continue
        name = f"{match[1]} ({match[2]})"
        if name not in indexes:
            indexes[name] = len(strings)
            strings.append(name)
        functions["name"][index] = indexes[name]


def add_chrome_trace_markers(profile, trace, clock_origin_ms):
    """Merge Chromium UserTiming events into a processed Samply profile."""
    events = trace.get("traceEvents", [])
    thread_names = {
        (str(event["pid"]), str(event["tid"])): event.get("args", {}).get("name")
        for event in events
        if event.get("ph") == "M" and event.get("name") == "thread_name"
    }
    threads = {
        (str(thread["pid"]), str(thread["tid"])): thread
        for thread in profile["threads"]
    }
    main_threads = {
        str(thread["pid"]): thread
        for thread in profile["threads"]
        if thread.get("isMainThread")
    }
    strings = profile["shared"]["stringArray"]
    string_indexes = {value: index for index, value in enumerate(strings)}
    if "UserTiming" not in string_indexes:
        string_indexes["UserTiming"] = len(strings)
        strings.append("UserTiming")
    schemas = profile["meta"].setdefault("markerSchema", [])
    if not any(schema["name"] == "UserTiming" for schema in schemas):
        schemas.append({
            "name": "UserTiming",
            "display": ["marker-chart", "marker-table"],
            "chartLabel": "{marker.data.name}",
            "tableLabel": "{marker.data.name}",
            "tooltipLabel": "{marker.data.name}",
            "fields": [
                {
                    "key": "name",
                    "label": "Name",
                    "format": "unique-string",
                    "searchable": True,
                },
                {"key": "entryType", "label": "Entry Type", "format": "string"},
            ],
        })
    category = next(
        (
            index
            for index, value in enumerate(profile["meta"]["categories"])
            if value["name"] == "Other"
        ),
        0,
    )
    pending = {}
    changed_threads = set()
    added = 0

    for event in events:
        if "blink.user_timing" not in event.get("cat", "").split(","):
            continue
        if "ts" not in event or "name" not in event:
            continue
        key = (str(event["pid"]), str(event["tid"]))
        thread = threads.get(key)
        if thread is None and thread_names.get(key) in (
            "CrRendererMain",
            "CrBrowserMain",
        ):
            thread = main_threads.get(key[0])
        if thread is None:
            continue

        phase = event.get("ph")
        start = event["ts"] / 1000
        end = None
        if phase == "b":
            event_id = json.dumps(event.get("id2", event.get("id")), sort_keys=True)
            pending[(key, event["name"], event_id)] = start
            continue
        if phase == "e":
            event_id = json.dumps(event.get("id2", event.get("id")), sort_keys=True)
            end = start
            start = pending.pop((key, event["name"], event_id), None)
            if start is None:
                continue
        elif phase == "X":
            end = start + event.get("dur", 0) / 1000
        elif phase not in ("R", "I", "i"):
            continue

        # Chrome traces and the native recorder use the monotonic clock.
        start += clock_origin_ms - profile["meta"]["startTime"]
        if end is not None:
            end += clock_origin_ms - profile["meta"]["startTime"]
            if end < start:
                continue
        name = event["name"]
        if name not in string_indexes:
            string_indexes[name] = len(strings)
            strings.append(name)
        marker = {
            "name": string_indexes["UserTiming"],
            "startTime": start,
            "endTime": end,
            "phase": 0 if end is None else 1,
            "category": category,
            "data": {
                "type": "UserTiming",
                "entryType": "mark" if end is None else "measure",
                "name": string_indexes[name],
            },
        }
        markers = thread["markers"]
        for column in markers:
            if column != "length":
                markers[column].append(marker.get(column))
        markers["length"] += 1
        changed_threads.add((str(thread["pid"]), str(thread["tid"])))
        added += 1

    for key in changed_threads:
        markers = threads[key]["markers"]
        order = sorted(
            range(markers["length"]),
            key=lambda index: (
                markers["startTime"][index]
                if markers["startTime"][index] is not None
                else markers["endTime"][index]
            ),
        )
        for column in markers:
            if column != "length":
                markers[column] = [markers[column][index] for index in order]
    return added


class ChromeTrace(RaptorProfiling):
    """
    Handle Tracing for chrom* applications.

    This allows us to collect Chrome profiling data and to zip results into one file.
    """

    def __init__(self, upload_dir, raptor_config, test_config):
        super().__init__(upload_dir, raptor_config, test_config)

        # define the key in the results json for traces
        self.profile_entry_string = "timeline"

        # Make sure no archive already exists in the location where
        # we plan to output our profiler archive
        self.profile_arcname = Path(
            self.upload_dir, "profile_{}.zip".format(self.test_config["name"])
        )
        LOG.info(f"Clearing archive {self.profile_arcname}")
        mozfile.remove(self.profile_arcname)

        LOG.info(
            f"Activating chrome tracing! temp profile dir: {self.temp_profile_dir}"
        )

    @property
    def _is_extra_profiler_run(self):
        return self.raptor_config.get("extra_profiler_run", False)

    def output_trace(self):
        """Collect and output Chrome Trace data for all cycles of the test

        Write the profiles into a set of folders formatted as:
        <TEST-NAME>-<TEST-RUN-TYPE>.
        <TEST-RUN-TYPE> can be pageload-{warm,cold} or {test-type}
        only for the tests that are not a pageload test.
        For example, "cnn-pageload-warm".
        The file names are formatted as <ITERATION-TYPE>-<ITERATION>
        to clearly indicate without redundant information.
        For example, "browser-cycle-1".
        """

        profiles = self.collect_profiles()
        if len(profiles) == 0:
            if self._is_extra_profiler_run:
                LOG.info("No profiles collected in the extra profiler run")
            else:
                LOG.error("No profiles collected")
            return

        try:
            mode = zipfile.ZIP_DEFLATED
        except NameError:
            mode = zipfile.ZIP_STORED

        # Compute the in-archive paths from the profiles that exist, so that
        # a missing profile cannot force collision aliases on the others.
        existing_profiles = []
        for profile_info in profiles:
            if not Path(profile_info["path"]).exists():
                if self._is_extra_profiler_run:
                    LOG.info("Trace not found on extra profiler run.")
                else:
                    LOG.error("Trace not found.")
                continue
            existing_profiles.append(profile_info)
        archive_paths = _profile_archive_paths(self.test_config, existing_profiles)

        with zipfile.ZipFile(self.profile_arcname, "a", mode) as arc:
            for profile_info, path_in_zip in zip(existing_profiles, archive_paths):
                profile_path = profile_info["path"]

                LOG.info(f"Opening profile at {profile_path}")
                try:
                    profile = self._open_profile_file(profile_path)
                except FileNotFoundError:
                    if self._is_extra_profiler_run:
                        LOG.info("Trace not found on extra profiler run.")
                    else:
                        LOG.error("Trace not found.")
                    continue

                try:
                    LOG.info(
                        f"Adding profile {profile_path} to archive "
                        f"{self.profile_arcname} as {path_in_zip}"
                    )
                    arc.writestr(
                        str(path_in_zip),
                        json.dumps(profile, ensure_ascii=False).encode("utf-8"),
                    )
                except Exception:
                    LOG.exception(
                        f"Failed to add profile {profile_path} to archive "
                        f"{self.profile_arcname}"
                    )
                    raise

        # save the latest chrome trace archive to an env var, so later on
        # it can be viewed automatically via the view-gecko-profile tool.
        # since we are using the firefox profiler to view the trace, it
        # is convenient to just use the same env var.
        os.environ["RAPTOR_LATEST_PROFILE"] = str(
            self.profile_arcname
        )  # convert posixpath object to string for environment

    def clean(self):
        """
        Clean up temp folders created with the instance creation.
        """
        super().clean()
