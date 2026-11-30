# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Minimal asyncio WebDriver client used to drive Firefox through geckodriver."""

import asyncio
import contextlib
import json
import re
import socket
from asyncio.subprocess import DEVNULL, PIPE

import aiohttp

from condprof.util import logger

MIN_GECKODRIVER_VERSION = (0, 16, 1)


class WebDriverError(Exception):
    pass


class SessionStartError(WebDriverError):
    pass


def free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("0.0.0.0", 0))
        return sock.getsockname()[1]


async def _request(http, url, method, data=None):
    """Send a WebDriver command and return the decoded JSON body.

    WebDriver errors are returned in the body rather than raised, so a
    failing command never aborts a scenario.
    """
    headers = {}
    body = None
    if method in ("POST", "PUT"):
        headers = {"Content-Type": "application/json"}
        body = json.dumps(data if data is not None else {})
    async with http.request(method, url, data=body, headers=headers) as response:
        content = await response.read()
    try:
        return json.loads(content)
    except ValueError:
        logger.error(f"Could not decode the WebDriver response to {method} {url}")
        return {}


class Session:
    def __init__(self, http, prefix):
        self.http = http
        self.prefix = prefix

    async def _request(self, url, method, data=None):
        result = await _request(self.http, self.prefix + url, method, data)
        if isinstance(result, dict):
            return result.get("value")
        return None

    async def get(self, url):
        await self._request(url="/url", method="POST", data={"url": url})

    async def get_window_handles(self):
        return await self._request(url="/window/handles", method="GET")

    async def switch_to_window(self, handle):
        await self._request(
            url="/window", method="POST", data={"handle": handle, "name": handle}
        )

    async def close(self):
        await self._request(url="", method="DELETE")


class WebDriver:
    def __init__(self, http, url, process):
        self.http = http
        self.url = url
        self.process = process

    async def new_session(self, capabilities):
        response = await _request(
            self.http,
            self.url + "/session",
            "POST",
            {"capabilities": {"alwaysMatch": capabilities}},
        )
        if not isinstance(response, dict):
            response = {}
        value = response if "sessionId" in response else response.get("value")
        if not isinstance(value, dict) or "sessionId" not in value:
            error = value if isinstance(value, dict) else {}
            raise SessionStartError(
                f"{error.get('error', 'Unknown')}: {error.get('message', '')}"
            )
        return Session(self.http, f"{self.url}/session/{value['sessionId']}")

    async def close(self):
        await self.http.close()
        await _stop_process(self.process)


async def _stop_process(process):
    if process.returncode is not None:
        return
    process.terminate()
    try:
        await asyncio.wait_for(process.wait(), 1)
    except asyncio.TimeoutError:
        process.kill()
        await process.wait()


async def _service_ready(http, url):
    try:
        async with http.get(url + "/status") as response:
            return 200 <= response.status < 300
    except aiohttp.ClientConnectionError:
        return False


async def subprocess_based_service(cmd, service_url, log_file, start_timeout=15):
    """Start the WebDriver server in `cmd` and wait until `service_url` answers."""
    process = await asyncio.create_subprocess_exec(
        *cmd, stdout=log_file, stderr=log_file, stdin=DEVNULL
    )
    http = aiohttp.ClientSession()

    async def wait_until_ready():
        delay = 0.01
        while not await _service_ready(http, service_url):
            await asyncio.sleep(delay)
            delay = min(delay * 2, 1)

    try:
        await asyncio.wait_for(wait_until_ready(), start_timeout)
    except asyncio.TimeoutError:
        await http.close()
        await _stop_process(process)
        raise WebDriverError(f"{cmd[0]} did not start on {service_url}")
    except BaseException:
        await http.close()
        await _stop_process(process)
        raise
    return WebDriver(http, service_url, process)


class Geckodriver:
    def __init__(self, binary="geckodriver", log_file=None):
        self.binary = binary
        self.log_file = log_file

    async def _check_version(self):
        process = await asyncio.create_subprocess_exec(
            self.binary, "--version", stdout=PIPE, stderr=PIPE, stdin=DEVNULL
        )
        out, err = await process.communicate()
        if process.returncode != 0:
            raise WebDriverError(f"{self.binary} --version failed: {err.decode()}")
        match = re.search(r"geckodriver (\d+)\.(\d+)(?:\.(\d+))?", out.decode())
        if match is None:
            raise WebDriverError(f"Could not determine the version of {self.binary}")
        version = tuple(int(part or 0) for part in match.groups())
        if version < MIN_GECKODRIVER_VERSION:
            raise WebDriverError(
                f"geckodriver {match.group(0)} is too old, "
                f"{'.'.join(map(str, MIN_GECKODRIVER_VERSION))} or higher is required"
            )

    async def start(self):
        raise NotImplementedError()


@contextlib.asynccontextmanager
async def get_session(service, capabilities):
    driver = await service.start()
    try:
        session = await driver.new_session(capabilities)
        try:
            yield session
        finally:
            await session.close()
    finally:
        await driver.close()
