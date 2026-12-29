# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Serves the pages behind the synthetic origins of storage scenarios.

Origins are `http://<host>.localhost:<port>`: Gecko resolves `*.localhost`
to the loopback address without DNS and treats it as a secure context, so
one server on a fixed port answers for any number of hosts and the pages get
IndexedDB, Cache API and OPFS over plain HTTP. The port is part of the origin,
so the profile built for a scenario only matches a test run on the same port.
"""

import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

from condprof.util import logger

HOST = "127.0.0.1"
CONTENT_TYPE = "text/html; charset=utf-8"
# A 404 must not outlive the build in the profile's HTTP cache.
CACHE_CONTROL = {200: "public, max-age=31536000, immutable", 404: "no-store"}


def origin(host, port):
    """The origin string of a synthetic host, as principals spell it."""
    return f"http://{host}.localhost:{port}"


def origin_url(host, port, path=""):
    return f"{origin(host, port)}/{path.lstrip('/')}"


class OriginServer:
    """HTTP server answering GET requests from `routes`, a mapping from the
    first path component to the bytes body served under it."""

    def __init__(self, port, routes):
        self.port = port
        self.routes = dict(routes)
        self.httpd = None
        self.thread = None

    def start(self):
        routes = self.routes

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_GET(self):
                parts = urlsplit(self.path).path.strip("/").split("/", 1)
                body = routes.get(parts[0])
                if body is None:
                    body = b"Unknown resource; expected one of %s." % ", ".join(
                        sorted(routes)
                    ).encode("ascii")
                    status = 404
                else:
                    status = 200
                self.send_response(status)
                self.send_header("Content-Type", CONTENT_TYPE)
                self.send_header("Cache-Control", CACHE_CONTROL[status])
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, fmt, *args):
                logger.info("origin server: " + fmt % args)

        # HTTPServer binds with SO_REUSEADDR, which on Windows lets a second
        # server bind to a port that already has a listener, so check first.
        with socket.socket() as probe:
            probe.settimeout(0.5)
            busy = probe.connect_ex((HOST, self.port)) == 0
        if busy:
            raise OSError(
                f"Cannot serve the scenario origins on {HOST}:{self.port}: "
                "something is already listening there. The port is part of the "
                "origins the profile was built for, so it cannot be changed; "
                "free it and retry."
            )
        try:
            self.httpd = ThreadingHTTPServer((HOST, self.port), Handler)
        except OSError as e:
            raise OSError(
                f"Cannot serve the scenario origins on {HOST}:{self.port}: {e}"
            ) from e
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        logger.info(f"Serving scenario origins on {HOST}:{self.port}")
        return self

    def stop(self):
        if self.httpd is None:
            return
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(5)
        self.httpd = None
        self.thread = None
