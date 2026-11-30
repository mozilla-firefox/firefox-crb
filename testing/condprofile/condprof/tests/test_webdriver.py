# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import asyncio
import contextlib
import json
import os
import socket
import sys

import mozunit
import pytest

from condprof import webdriver

FAKE_GECKODRIVER = os.path.join(os.path.dirname(__file__), "fakegeckodriver.py")


class FakeResponse:
    def __init__(self, body):
        self.body = body

    async def read(self):
        return self.body


class FakeHTTP:
    def __init__(self, *bodies):
        self.bodies = list(bodies)
        self.requests = []
        self.closed = False

    @contextlib.asynccontextmanager
    async def request(self, method, url, data=None, headers=None):
        self.requests.append((method, url, data, headers))
        yield FakeResponse(self.bodies.pop(0))

    async def close(self):
        self.closed = True


class FakeProcess:
    def __init__(self, returncode=0, out=b"", err=b""):
        self.returncode = returncode
        self.out = out
        self.err = err

    async def communicate(self):
        return self.out, self.err


class FakeGeckodriver(webdriver.Geckodriver):
    async def start(self):
        port = webdriver.free_port()
        self.process_cmd = [sys.executable, "-u", FAKE_GECKODRIVER, "--port", str(port)]
        self.driver = await webdriver.subprocess_based_service(
            self.process_cmd, f"http://127.0.0.1:{port}", self.log_file
        )
        return self.driver


def test_get_session_drives_fake_geckodriver_and_stops_it(tmp_path):
    async def scenario(log_file):
        service = FakeGeckodriver(log_file=log_file)
        async with webdriver.get_session(service, {"browserName": "firefox"}) as s:
            await s.get("https://example.com")
            await s._request(url="/window/new", method="POST", data={"type": "tab"})
            handles = await s.get_window_handles()
            await s.switch_to_window(handles[-1])
            context = await s._request(url="/moz/context", method="GET")
        return service.driver, handles, context

    with open(tmp_path / "geckodriver.log", "w") as log_file:
        driver, handles, context = asyncio.run(scenario(log_file))

    assert handles == [0, 1]
    assert context == "chrome"
    assert driver.process.returncode is not None
    assert driver.http.closed
    log = (tmp_path / "geckodriver.log").read_text()
    assert "POST /session" in log
    assert "/url" in log


def test_session_sends_json_body_only_for_post_and_put():
    http = FakeHTTP(b'{"value": null}', b'{"value": [1, 2]}', b'{"value": null}')
    session = webdriver.Session(http, "http://wd/session/1")

    async def commands():
        await session.get("https://example.com")
        handles = await session.get_window_handles()
        await session.close()
        return handles

    assert asyncio.run(commands()) == [1, 2]
    assert http.requests == [
        (
            "POST",
            "http://wd/session/1/url",
            json.dumps({"url": "https://example.com"}),
            {"Content-Type": "application/json"},
        ),
        ("GET", "http://wd/session/1/window/handles", None, {}),
        ("DELETE", "http://wd/session/1", None, {}),
    ]


def test_session_request_posts_empty_object_when_data_is_none():
    http = FakeHTTP(b"{}")
    session = webdriver.Session(http, "")
    asyncio.run(session._request(url="/x", method="PUT"))
    assert http.requests[0][2] == "{}"


@pytest.mark.parametrize(
    "body, expected",
    [
        (
            b'{"value": {"error": "unknown error", "message": "boom"}}',
            {"error": "unknown error", "message": "boom"},
        ),
        (b"not json", None),
        (b"[1, 2]", None),
        (b'{"value": "ok"}', "ok"),
    ],
)
def test_session_request_returns_value_without_raising_webdriver_errors(body, expected):
    session = webdriver.Session(FakeHTTP(body), "")
    assert asyncio.run(session._request(url="/x", method="GET")) == expected


@pytest.mark.parametrize(
    "body",
    [
        {"sessionId": "abc", "capabilities": {}},
        {"value": {"sessionId": "abc", "capabilities": {}}},
    ],
)
def test_new_session_accepts_w3c_and_legacy_responses(body):
    http = FakeHTTP(json.dumps(body).encode())
    driver = webdriver.WebDriver(http, "http://wd", None)
    session = asyncio.run(driver.new_session({"browserName": "firefox"}))
    assert session.prefix == "http://wd/session/abc"
    assert http.requests[0][1] == "http://wd/session"
    assert json.loads(http.requests[0][2]) == {
        "capabilities": {"alwaysMatch": {"browserName": "firefox"}}
    }


@pytest.mark.parametrize(
    "body, message",
    [
        (
            {"value": {"error": "session not created", "message": "no binary"}},
            "session not created: no binary",
        ),
        ({"value": None}, "Unknown: "),
        ({"value": "weird"}, "Unknown: "),
        ([1, 2], "Unknown: "),
    ],
)
def test_new_session_raises_session_start_error(body, message):
    driver = webdriver.WebDriver(FakeHTTP(json.dumps(body).encode()), "", None)
    with pytest.raises(webdriver.SessionStartError, match=message):
        asyncio.run(driver.new_session({}))


def test_get_session_closes_driver_when_session_does_not_start():
    http = FakeHTTP(b'{"value": {"error": "session not created"}}')

    class Service:
        async def start(self):
            return webdriver.WebDriver(http, "", FakeProcess(returncode=0))

    async def run():
        async with webdriver.get_session(Service(), {}):
            pass

    with pytest.raises(webdriver.SessionStartError):
        asyncio.run(run())
    assert http.closed


def test_subprocess_based_service_stops_process_that_never_answers(tmp_path):
    port = webdriver.free_port()
    cmd = [sys.executable, "-c", "import time; time.sleep(60)"]
    processes = []
    real_exec = asyncio.create_subprocess_exec

    async def recording_exec(*args, **kw):
        process = await real_exec(*args, **kw)
        processes.append(process)
        return process

    async def run():
        with open(tmp_path / "log", "w") as log_file:
            with pytest.raises(webdriver.WebDriverError, match="did not start"):
                await webdriver.subprocess_based_service(
                    cmd, f"http://127.0.0.1:{port}", log_file, start_timeout=0.5
                )

    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(webdriver.asyncio, "create_subprocess_exec", recording_exec)
        asyncio.run(run())
    assert processes[0].returncode is not None


def test_free_port_returns_bindable_port():
    port = webdriver.free_port()
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", port))


@pytest.mark.parametrize(
    "process, error",
    [
        (FakeProcess(out=b"geckodriver 0.36.0 (abc 2025-01-01)"), None),
        (FakeProcess(out=b"geckodriver 0.17"), None),
        (FakeProcess(out=b"geckodriver 0.16.0"), "too old"),
        (FakeProcess(out=b"Python 3.12"), "Could not determine"),
        (FakeProcess(returncode=1, err=b"not found"), "--version failed: not found"),
    ],
)
def test_check_version(monkeypatch, process, error):
    calls = []

    async def fake_exec(*args, **kw):
        calls.append(args)
        return process

    monkeypatch.setattr(webdriver.asyncio, "create_subprocess_exec", fake_exec)
    driver = webdriver.Geckodriver(binary="gd")
    if error is None:
        asyncio.run(driver._check_version())
    else:
        with pytest.raises(webdriver.WebDriverError, match=error):
            asyncio.run(driver._check_version())
    assert calls == [("gd", "--version")]


def test_geckodriver_start_must_be_overridden():
    with pytest.raises(NotImplementedError):
        asyncio.run(webdriver.Geckodriver().start())


if __name__ == "__main__":
    mozunit.main()
