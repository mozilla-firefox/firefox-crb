# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""
Runs the WebTransport perftests in a browser against a local http3server.

The server presents a short-lived ECDSA certificate that pages accept through
serverCertificateHashes, so neither Firefox nor Chrome needs its certificate
checks relaxed.  Each browser cycle gets a fresh server, as Chrome abandons its
connections without closing them and the server keeps them until they time
out.
"""

import base64
import datetime
import hashlib
import http.server
import io
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import threading

from mozperftest.test.browsertime import add_option

TOPSRCDIR = pathlib.Path(__file__).resolve().parents[4]
PERF_DIR = TOPSRCDIR / "dom" / "webtransport" / "test" / "perf"
XPCSHELL_DIR = TOPSRCDIR / "dom" / "webtransport" / "test" / "xpcshell"
CERT_NICKNAME = " HTTP2 Test Cert"

_state = {}


def _bin_dir():
    if "MOZ_HTTP3_SERVER_PATH" in os.environ:
        return pathlib.Path(os.environ["MOZ_HTTP3_SERVER_PATH"]).parent
    from mozbuild.base import MozbuildObject

    return pathlib.Path(MozbuildObject.from_environment().topobjdir) / "dist" / "bin"


def _run_nss_tool(tool, *args):
    bin_dir = _bin_dir()
    env = dict(os.environ, LD_LIBRARY_PATH=str(bin_dir))
    subprocess.run(
        [str(bin_dir / tool), *args], check=True, env=env, stdout=subprocess.DEVNULL
    )


# Replaces the server certificate in a copy of the test server's database with
# a self-signed ECDSA one valid for under the 14 days serverCertificateHashes
# allows, and returns its SHA-256 hash.
def _make_cert_db(db_dir):
    sys.path.insert(0, str(TOPSRCDIR / "security" / "manager" / "tools"))
    import pycert
    import pykey

    today = datetime.date.today()
    spec = "\n".join([
        "issuer:localhost",
        "subject:localhost",
        f"validity:{today - datetime.timedelta(days=1):%Y%m%d}-"
        f"{today + datetime.timedelta(days=12):%Y%m%d}",
        "issuerKey:secp256r1",
        "subjectKey:secp256r1",
        "signature:ecdsaWithSHA256",
        "extension:subjectAlternativeName:localhost",
        "extension:extKeyUsage:serverAuth",
    ])
    cert = pycert.Certificate(io.StringIO(spec))
    key = pykey.keyFromSpecification("secp256r1")

    shutil.copytree(TOPSRCDIR / "netwerk" / "test" / "http3serverDB", db_dir)
    work = db_dir.parent
    (work / "cert.pem").write_text(cert.toPEM())
    (work / "key.pem").write_text(key.toPEM())
    subprocess.run(
        [
            "openssl",
            "pkcs12",
            "-export",
            "-inkey",
            work / "key.pem",
            "-in",
            work / "cert.pem",
            "-name",
            CERT_NICKNAME,
            "-out",
            work / "cert.p12",
            "-passout",
            "pass:password",
        ],
        check=True,
    )
    _run_nss_tool("certutil", "-D", "-d", f"sql:{db_dir}", "-n", CERT_NICKNAME)
    _run_nss_tool(
        "pk12util",
        "-i",
        str(work / "cert.p12"),
        "-d",
        f"sql:{db_dir}",
        "-W",
        "password",
    )
    return base64.b64encode(hashlib.sha256(cert.toDER()).digest()).decode()


class _Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path == "/config":
            body = json.dumps({
                "port": _state["port"],
                "certHash": _state["cert_hash"],
            }).encode()
            ctype = "application/json"
        elif self.path.startswith("/xpcshell/"):
            body = (XPCSHELL_DIR / os.path.basename(self.path)).read_bytes()
            ctype = "text/javascript"
        else:
            body = (PERF_DIR / "webtransport_bench.html").read_bytes()
            ctype = "text/html"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        # Cross-origin isolation gives the page fine-grained timers.
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def before_runs(env):
    _state["tmp"] = tempfile.mkdtemp(prefix="webtransport-perf-")
    _state["db"] = pathlib.Path(_state["tmp"], "db")
    _state["cert_hash"] = _make_cert_db(_state["db"])

    _state["httpd"] = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    threading.Thread(target=_state["httpd"].serve_forever, daemon=True).start()
    add_option(
        env, "browsertime.url", f"http://localhost:{_state['httpd'].server_port}/"
    )
    # --app only labels the results; browsertime runs Firefox unless told
    # otherwise.
    if env.get_arg("app") == "chrome":
        add_option(env, "browser", "chrome")
    if os.environ.get("MOZ_HEADLESS"):
        add_option(env, "headless", "true")


def before_cycle(metadata, env, cycle, script):
    # The server exits when its stdin closes.
    server = subprocess.Popen(
        [str(_bin_dir() / "http3server"), str(_state["db"])],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        env=dict(os.environ, LD_LIBRARY_PATH=str(_bin_dir())),
        text=True,
    )
    _state["port"] = re.search(r"ports ([0-9]+),", server.stdout.readline()).group(1)
    threading.Thread(target=server.stdout.read, daemon=True).start()
    _state["server"] = server


def after_cycle(metadata, env, cycle, script):
    _state["server"].terminate()
    _state["server"].wait()


def after_runs(env):
    _state["httpd"].shutdown()
    shutil.rmtree(_state["tmp"], ignore_errors=True)
