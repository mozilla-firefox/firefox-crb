# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import socket
import unittest
import urllib.error
import urllib.request

from condprof.origin_server import HOST, OriginServer, origin, origin_url


def free_port():
    with socket.socket() as s:
        s.bind((HOST, 0))
        return s.getsockname()[1]


class TestOriginServer(unittest.TestCase):
    def setUp(self):
        self.port = free_port()
        self.server = OriginServer(self.port, {"ls": b"<p>ls</p>", "idb": b"idb"})
        self.server.start()
        self.addCleanup(self.server.stop)

    def get(self, path):
        with urllib.request.urlopen(f"http://{HOST}:{self.port}{path}") as res:
            return res.status, res.read(), res.headers

    def test_serves_route_by_first_path_component(self):
        status, body, headers = self.get("/ls/anything/else?x=1")
        self.assertEqual(status, 200)
        self.assertEqual(body, b"<p>ls</p>")
        self.assertEqual(headers["Content-Type"], "text/html; charset=utf-8")
        self.assertIn("immutable", headers["Cache-Control"])
        self.assertEqual(self.get("/idb/")[1], b"idb")

    def test_unknown_route_is_404(self):
        with self.assertRaises(urllib.error.HTTPError) as cm:
            self.get("/nope/")
        self.assertEqual(cm.exception.code, 404)
        self.assertEqual(cm.exception.headers["Cache-Control"], "no-store")
        self.assertIn(b"idb, ls", cm.exception.read())

    def test_busy_port_names_the_port(self):
        with self.assertRaises(OSError) as cm:
            OriginServer(self.port, {}).start()
        self.assertIn(str(self.port), str(cm.exception))

    def test_stop_is_idempotent(self):
        self.server.stop()
        self.server.stop()


class TestOriginUrl(unittest.TestCase):
    def test_origin_url(self):
        self.assertEqual(
            origin_url("test-abcd", 8771, "/ls/"),
            "http://test-abcd.localhost:8771/ls/",
        )
        self.assertEqual(origin_url("h", 1), "http://h.localhost:1/")
        self.assertEqual(origin("h", 1), "http://h.localhost:1")


if __name__ == "__main__":
    unittest.main()
