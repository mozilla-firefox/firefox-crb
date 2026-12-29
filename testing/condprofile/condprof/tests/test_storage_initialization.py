# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import asyncio
import importlib
import json

import mozunit
import pytest

from condprof.tests import fakearsenic  # noqa

from condprof.tests.fakearsenic import FakeSession  # isort: skip

# The package exports the scenario function under the module's name.
scenario = importlib.import_module("condprof.scenarii.storage_initialization")


@pytest.fixture
def harness(monkeypatch):
    """Records kills, quits and sleeps instead of performing them."""
    events = []

    def do_dirty_shutdown(session, logger, options):
        events.append(("kill", options["dirty_shutdown"]))

    async def quit_browser(session):
        events.append(("quit",))

    async def sleep(seconds):
        events.append(("sleep", round(seconds * 1000)))

    monkeypatch.setattr(scenario, "do_dirty_shutdown", do_dirty_shutdown)
    monkeypatch.setattr("condprof.helpers.quit_browser", quit_browser)
    monkeypatch.setattr(scenario.asyncio, "sleep", sleep)
    return events


def _run(options, result=None):
    session = FakeSession(
        script_results=[result or {"result": 0, "origins": 2, "tabs": 0}]
    )
    asyncio.run(scenario.storage_initialization(session, options))
    (script_call,) = [
        request for request in session.requests if request[0] == "/execute/async"
    ]
    return json.loads(script_call[2]["args"][0])


def test_clean_step_waits_for_the_writes_then_idles(harness):
    script_options = _run({"max_urls": 2, "idle_time_ms": 50})
    assert len(script_options["origins"]) == 2
    assert script_options["flush_count"] is None
    assert harness == [("sleep", 50)]


def test_dirty_shutdown_true_kills_after_the_writes(harness):
    _run({"max_urls": 2, "dirty_shutdown": True, "idle_time_ms": None})
    assert harness == [("kill", True)]


@pytest.mark.parametrize(
    "max_urls, fraction, expected",
    [(100, 0.5, 50), (3, 0.5, 2), (2, 0.01, 1), (7, 1, 7), (7, 0, 0)],
)
def test_flush_fraction_becomes_an_origin_count(harness, max_urls, fraction, expected):
    script_options = _run({"max_urls": max_urls, "flush_fraction": fraction})
    assert len(script_options["origins"]) == max_urls
    assert script_options["flush_count"] == expected


@pytest.mark.parametrize("fraction", [1.5, -0.5, "half"])
def test_flush_fraction_outside_the_unit_interval_is_rejected(harness, fraction):
    with pytest.raises(ValueError, match="flush_fraction"):
        _run({"max_urls": 2, "flush_fraction": fraction})
    assert harness == []


def test_during_shutdown_quits_then_kills_after_the_delay(harness):
    _run({
        "max_urls": 2,
        "dirty_shutdown": "during_shutdown",
        "idle_time_ms": None,
        "kill_delay_ms": 70,
    })
    assert harness == [("quit",), ("sleep", 70), ("kill", "during_shutdown")]


def test_unknown_dirty_shutdown_mode_is_rejected(harness):
    with pytest.raises(ValueError, match="dirty_shutdown"):
        _run({"max_urls": 2, "dirty_shutdown": "sometime"})
    assert harness == []


def test_script_failure_is_an_error(harness):
    with pytest.raises(Exception, match="Populating the profile failed"):
        _run({"max_urls": 2}, result={"result": 1, "result_message": "boom"})


if __name__ == "__main__":
    mozunit.main()
