#!/usr/bin/env python
import json
import os
import threading
from contextlib import ExitStack
from pathlib import Path
from unittest import mock

import mozinfo
import mozunit
import pytest
import requests
from mozproxy import get_playback
from support import firefox_binary, tempdir

here = Path(__file__).parent


class Process:
    def __init__(self, *args, **kw):
        pass

    def run(self):
        print("I am running something")

    def poll(self):
        return None

    def communicate(self):
        return (["mock stdout"], ["mock stderr"])

    def wait(self):
        return 0

    def kill(self, sig=9):
        pass

    proc = object()
    pid = 1234
    stderr = stdout = []
    returncode = 0


_RETRY = 0


class ProcessWithRetry(Process):
    def __init__(self, *args, **kw):
        Process.__init__(self, *args, **kw)

    def wait(self):
        global _RETRY  # noqa: PLW0603
        _RETRY += 1
        if _RETRY >= 2:
            _RETRY = 0
            return 0
        return -1


def kill(pid, signal):
    if pid == 1234:
        return
    return os.kill(pid, signal)


def get_status_code(url, playback):
    response = requests.get(
        url=url, proxies={"http": f"http://{playback.host}:{playback.port}/"}
    )
    return response.status_code


def test_mitm_check_proxy(*args):
    # test setup
    pageset_name = str(here / "files" / "mitm5-linux-firefox-amazon.manifest")

    config = {
        "playback_tool": "mitmproxy",
        "playback_files": [str(here / "files" / pageset_name)],
        "playback_version": "8.1.1",
        "platform": mozinfo.os,
        "run_local": "MOZ_AUTOMATION" not in os.environ,
        "app": "firefox",
        "host": "127.0.0.1",
    }

    with tempdir() as obj_path:
        config["obj_path"] = obj_path
        config["binary"] = firefox_binary(obj_path)
        playback = get_playback(config)
        assert playback is not None

        try:
            playback.start()

            url = "https://m.media-amazon.com/images/G/01/csm/showads.v2.js"
            assert get_status_code(url, playback) == 200

            url = "http://mozproxy/checkProxy"
            assert get_status_code(url, playback) == 404
        finally:
            playback.stop()


@mock.patch("mozproxy.backends.mitm.Mitmproxy.check_proxy")
@mock.patch(
    "mozproxy.backends.mitm.mitm.Mitmproxy._build_replay_paths",
    return_value=["/tmp/fake.mp"],
)
@mock.patch("mozproxy.backends.mitm.mitm.ProcessHandler", new=Process)
@mock.patch("mozproxy.utils.Popen", new=Process)
@mock.patch("os.kill", new=kill)
def test_mitm(*args):
    pageset_name = str(here / "files" / "mitm5-linux-firefox-amazon.manifest")

    config = {
        "playback_tool": "mitmproxy",
        "playback_files": [pageset_name],
        "playback_version": "8.1.1",
        "platform": mozinfo.os,
        "run_local": True,
        "app": "firefox",
        "host": "example.com",
    }

    with tempdir() as obj_path:
        config["obj_path"] = obj_path
        config["binary"] = firefox_binary(obj_path)
        playback = get_playback(config)
        assert playback is not None
        try:
            playback.start()
        finally:
            playback.stop()


@mock.patch("mozproxy.backends.mitm.Mitmproxy.check_proxy")
@mock.patch(
    "mozproxy.backends.mitm.mitm.Mitmproxy._build_replay_paths",
    return_value=["/tmp/fake.mp"],
)
@mock.patch("mozproxy.backends.mitm.mitm.ProcessHandler", new=Process)
@mock.patch("mozproxy.utils.Popen", new=Process)
@mock.patch("os.kill", new=kill)
def test_playback_setup_failed(*args):
    class SetupFailed(Exception):
        pass

    def setup(*args, **kw):
        def _s(self):
            raise SetupFailed("Failed")

        return _s

    pageset_name = str(here / "files" / "mitm5-linux-firefox-amazon.manifest")

    config = {
        "playback_tool": "mitmproxy",
        "playback_files": [pageset_name],
        "playback_version": "4.0.4",
        "platform": mozinfo.os,
        "run_local": True,
        "binary": "firefox",
        "app": "firefox",
        "host": "example.com",
    }

    prefix = "mozproxy.backends.mitm.desktop.MitmproxyDesktop."

    with tempdir() as obj_path:
        config["obj_path"] = obj_path
        with mock.patch(prefix + "setup", new_callable=setup):
            with mock.patch(prefix + "stop_mitmproxy_playback") as p:
                try:
                    pb = get_playback(config)
                    pb.start()
                except SetupFailed:
                    assert p.call_count == 1
                except Exception:
                    raise


@mock.patch("mozproxy.backends.mitm.Mitmproxy.check_proxy")
@mock.patch(
    "mozproxy.backends.mitm.mitm.Mitmproxy._build_replay_paths",
    return_value=["/tmp/fake.mp"],
)
@mock.patch("mozproxy.backends.mitm.mitm.ProcessHandler", new=ProcessWithRetry)
@mock.patch("mozproxy.utils.Popen", new=ProcessWithRetry)
@mock.patch("os.kill", new=kill)
def test_mitm_with_retry(*args):
    pageset_name = str(here / "files" / "mitm5-linux-firefox-amazon.manifest")

    config = {
        "playback_tool": "mitmproxy",
        "playback_files": [pageset_name],
        "playback_version": "8.1.1",
        "platform": mozinfo.os,
        "run_local": True,
        "app": "firefox",
        "host": "example.com",
    }

    with tempdir() as obj_path:
        config["obj_path"] = obj_path
        config["binary"] = firefox_binary(obj_path)
        playback = get_playback(config)
        assert playback is not None
        try:
            playback.start()
        finally:
            playback.stop()


def test_mitm_direct_mode():
    config = {
        "playback_tool": "mitmproxy",
        "playback_files": ["pageset.manifest"],
        "playback_mode": "direct",
        "playback_version": "12.2.1",
        "platform": mozinfo.os,
        "run_local": True,
        "binary": "/tmp/chrome",
        "app": "chrome",
        "host": "127.0.0.1",
    }

    process = mock.Mock(pid=1234)
    with tempdir() as obj_path:
        config["obj_path"] = obj_path
        playback = get_playback(config)
        playback.playback_files = [mock.Mock()]
        with ExitStack() as stack:
            stack.enter_context(
                mock.patch(
                    "mozproxy.backends.mitm.mitm.get_available_port",
                    side_effect=[18080, 18443],
                )
            )
            stack.enter_context(
                mock.patch(
                    "mozproxy.backends.mitm.mitm.Mitmproxy._build_replay_paths",
                    return_value=["/tmp/fake.mp"],
                )
            )
            stack.enter_context(
                mock.patch(
                    "mozproxy.backends.mitm.mitm.Mitmproxy.check_proxy",
                    return_value=True,
                )
            )
            process_handler = stack.enter_context(
                mock.patch(
                    "mozproxy.backends.mitm.mitm.ProcessHandler",
                    return_value=process,
                )
            )
            playback.start_mitmproxy("/tmp/mitmdump", "/tmp/chrome")

    command = process_handler.call_args.args[0]
    assert "--listen-port" not in command
    assert "reverse:http://example.invalid@18080" in command
    assert "reverse:https://example.invalid@18443" in command
    assert "keep_host_header=true" in command
    assert "alt_server_replay_ignore_port=true" in command


def test_mitm_direct_mode_rejects_unsupported_version():
    config = {
        "playback_tool": "mitmproxy",
        "playback_files": ["pageset.manifest"],
        "playback_mode": "direct",
        "playback_version": "6.0.2",
        "platform": mozinfo.os,
        "run_local": True,
        "binary": "/tmp/chrome",
        "app": "chrome",
        "host": "127.0.0.1",
    }

    with tempdir() as obj_path:
        config["obj_path"] = obj_path
        with pytest.raises(
            ValueError,
            match=(
                "Direct playback does not support mitmproxy 6.0.2; "
                "supported versions: 11.0.0, 12.2.1"
            ),
        ):
            get_playback(config)


def test_mitm_direct_mode_firefox_policy():
    config = {
        "playback_tool": "mitmproxy",
        "playback_files": ["pageset.manifest"],
        "playback_mode": "direct",
        "playback_version": "12.2.1",
        "platform": mozinfo.os,
        "run_local": True,
        "binary": "firefox",
        "app": "firefox",
        "host": "127.0.0.1",
    }

    with tempdir() as obj_path:
        config["obj_path"] = obj_path
        playback = get_playback(config)

    playback.cert_path = "/tmp/mitmproxy-ca-cert.cer"
    policies = json.loads(playback._policies_content())["policies"]
    assert policies == {
        "Certificates": {"Install": ["/tmp/mitmproxy-ca-cert.cer"]},
        "Proxy": {"Mode": "none", "Locked": True},
    }


@pytest.mark.parametrize(
    "playback_mode,expected_calls",
    [
        ("direct", [mock.call(7, (10240, -1)), mock.call(7, (256, -1))]),
        ("proxy", []),
    ],
)
def test_mitm_nofile_limit_for_mitmdump(playback_mode, expected_calls):
    config = {
        "playback_tool": "mitmproxy",
        "playback_files": ["pageset.manifest"],
        "playback_mode": playback_mode,
        "playback_version": "12.2.1",
        "platform": mozinfo.os,
        "run_local": True,
        "binary": "/tmp/chrome",
        "app": "chrome",
        "host": "127.0.0.1",
    }

    fake_resource = mock.Mock()
    fake_resource.RLIMIT_NOFILE = 7
    fake_resource.RLIM_INFINITY = -1
    fake_resource.getrlimit.return_value = (256, -1)
    process = mock.Mock(pid=1234)
    with tempdir() as obj_path:
        config["obj_path"] = obj_path
        playback = get_playback(config)
        playback.playback_files = [mock.Mock()]
        with ExitStack() as stack:
            stack.enter_context(
                mock.patch("mozproxy.backends.mitm.mitm.resource", fake_resource)
            )
            stack.enter_context(
                mock.patch(
                    "mozproxy.backends.mitm.mitm.get_available_port",
                    side_effect=[18080, 18443],
                )
            )
            stack.enter_context(
                mock.patch(
                    "mozproxy.backends.mitm.mitm.Mitmproxy._build_replay_paths",
                    return_value=["/tmp/fake.mp"],
                )
            )
            stack.enter_context(
                mock.patch(
                    "mozproxy.backends.mitm.mitm.Mitmproxy.check_proxy",
                    return_value=True,
                )
            )
            stack.enter_context(
                mock.patch(
                    "mozproxy.backends.mitm.mitm.ProcessHandler",
                    return_value=process,
                )
            )
            playback.start_mitmproxy("/tmp/mitmdump", "/tmp/chrome")

    assert fake_resource.setrlimit.call_args_list == expected_calls


def _manifest_playback(obj_path, entries):
    manifest_path = Path(obj_path, "pageset.manifest")
    manifest_path.write_text(json.dumps(entries))
    config = {
        "playback_tool": "mitmproxy",
        "playback_files": [str(manifest_path)],
        "playback_version": "12.2.1",
        "platform": mozinfo.os,
        "run_local": True,
        "binary": "/tmp/firefox",
        "app": "firefox",
        "host": "127.0.0.1",
        "obj_path": obj_path,
    }
    playback = get_playback(config)
    Path(playback.mozproxy_dir).mkdir(parents=True, exist_ok=True)
    return playback, manifest_path


def test_multi_file_manifest_downloads_files_in_parallel():
    entries = [
        {"filename": "site-b.zip", "digest": "b"},
        {"filename": "site-a.zip", "digest": "a"},
    ]
    barrier = threading.Barrier(len(entries), timeout=10)
    fetched = []

    def fake_download(manifest, run_local, raptor_dir):
        # Both downloads must run at the same time to pass the barrier.
        barrier.wait()
        fetched.extend(json.loads(Path(manifest).read_text()))

    with tempdir() as obj_path:
        playback, manifest_path = _manifest_playback(obj_path, entries)
        with mock.patch(
            "mozproxy.backends.mitm.mitm.tooltool_download", side_effect=fake_download
        ) as download:
            playback.download_manifest_file(str(manifest_path))

    assert download.call_count == 2
    assert sorted(fetched, key=lambda e: e["filename"]) == sorted(
        entries, key=lambda e: e["filename"]
    )
    assert [Path(f.recording_path).parent.name for f in playback.playback_files] == [
        "site-b",
        "site-a",
    ]


@pytest.mark.parametrize(
    "entries",
    [
        pytest.param([{"filename": "site.zip", "digest": "0"}], id="single-entry"),
        pytest.param(
            [
                {"filename": "site.zip", "digest": "0"},
                {"filename": "SITE.zip", "digest": "1"},
            ],
            id="filename-collision",
        ),
        pytest.param(
            [
                {"filename": "site0.zip", "digest": "0"},
                {"filename": "site1.zip", "digest": "0"},
            ],
            id="repeated-digest",
        ),
        pytest.param(
            [
                {"filename": "site0.zip", "digest": "0", "unpack": True},
                {"filename": "site1.zip", "digest": "1"},
            ],
            id="unpack",
        ),
    ],
)
def test_manifest_is_passed_to_tooltool_unchanged(entries):
    with tempdir() as obj_path:
        playback, manifest_path = _manifest_playback(obj_path, entries)
        with mock.patch("mozproxy.backends.mitm.mitm.tooltool_download") as download:
            playback.download_manifest_file(str(manifest_path))

    download.assert_called_once_with(str(manifest_path), True, playback.mozproxy_dir)
    assert len(playback.playback_files) == len(entries)


def test_multi_file_manifest_raises_when_one_download_fails():
    entries = [{"filename": f"site{i}.zip", "digest": str(i)} for i in range(2)]

    def fake_download(manifest, run_local, raptor_dir):
        if json.loads(Path(manifest).read_text())[0]["filename"] == "site1.zip":
            raise Exception("Command failed")

    with tempdir() as obj_path:
        playback, manifest_path = _manifest_playback(obj_path, entries)
        with mock.patch(
            "mozproxy.backends.mitm.mitm.tooltool_download", side_effect=fake_download
        ), mock.patch("mozproxy.backends.mitm.mitm.LOG") as log:
            with pytest.raises(Exception, match="Command failed"):
                playback.download_manifest_file(str(manifest_path))

    assert playback.playback_files == []
    log.error.assert_called_once_with("tooltool download of site1.zip failed")


if __name__ == "__main__":
    mozunit.main(runwith="pytest")
