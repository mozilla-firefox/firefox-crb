# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import socket
from unittest import mock

import mozunit
import pytest
from conftest import setup_args
from mach.filelock import FileLock


@pytest.fixture
def runtests_module(setup_test_harness, monkeypatch, tmp_path):
    monkeypatch.setenv("MOZBUILD_STATE_PATH", str(tmp_path))
    setup_test_harness(*setup_args)
    runtests = pytest.importorskip("runtests")
    monkeypatch.setattr(runtests, "_port_locks", {})
    return runtests


@pytest.fixture
def port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.mark.parametrize("host", ["127.0.0.1", "0.0.0.0"])
def test_port_in_use(runtests_module, host):
    with socket.socket() as s:
        s.bind((host, 0))
        s.listen()
        port = s.getsockname()[1]
        assert runtests_module._port_in_use(port)
        assert not runtests_module._claim_port(port)
        assert not runtests_module._port_locks

    assert not runtests_module._port_in_use(port)


def test_claimed_port_is_not_available_to_other_harnesses(
    runtests_module, port, tmp_path
):
    assert runtests_module._claim_port(port)
    assert runtests_module._claim_port(port), "the same harness can start servers again"

    other_harness = FileLock(tmp_path / f"mochitest-port-{port}.lock")
    with pytest.raises(TimeoutError):
        other_harness.acquire(timeout=0)


def test_port_claimed_by_another_harness(runtests_module, port, tmp_path):
    with FileLock(tmp_path / f"mochitest-port-{port}.lock"):
        assert not runtests_module._claim_port(port)

    assert runtests_module._claim_port(port)


def test_port_is_available_when_it_cannot_be_locked(runtests_module, port):
    with mock.patch.object(FileLock, "acquire", side_effect=PermissionError):
        assert runtests_module._claim_port(port)


def test_random_port_has_no_lock_file(runtests_module, tmp_path):
    md = runtests_module.MochitestDesktop("plain", {"log_tbpl": "-"})

    assert runtests_module._claim_port(md.findFreePort(socket.SOCK_STREAM))
    assert not list(tmp_path.glob("mochitest-port-*"))


if __name__ == "__main__":
    mozunit.main()
