# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import contextlib


class FakeSession:
    def __init__(self, handles=(0, 1, 2), context="chrome", script_results=None):
        self.handles = list(handles)
        self.context = context
        self.script_results = list(script_results or [])
        self.requests = []
        self.visited = []
        self.switched = []
        self.get_errors = []

    async def _request(self, url, method, data=None):
        self.requests.append((url, method, data))
        if url == "/moz/context" and method == "GET":
            return self.context
        if url == "/execute/async":
            if self.script_results:
                result = self.script_results.pop(0)
                if isinstance(result, Exception):
                    raise result
                return result
            return {"logs": []}
        return None

    async def get(self, url):
        if self.get_errors:
            error = self.get_errors.pop(0)
            if error is not None:
                raise error
        self.visited.append(url)

    async def get_window_handles(self):
        return list(self.handles)

    async def switch_to_window(self, handle):
        self.switched.append(handle)

    async def close(self):
        pass


def fake_get_session(session, calls=None):
    @contextlib.asynccontextmanager
    async def get_session(service, capabilities):
        if calls is not None:
            calls.append((service, capabilities))
        yield session

    return get_session
