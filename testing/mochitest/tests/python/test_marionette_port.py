# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import socket

import mozunit
import pytest
from conftest import setup_args
from mozprofile import Profile
from mozprofile.prefs import Preferences


@pytest.fixture
def prepare_port(setup_test_harness):
    setup_test_harness(*setup_args)
    runtests = pytest.importorskip("runtests")
    md = runtests.MochitestDesktop("plain", {"log_tbpl": "-"})
    md.profile = Profile()

    def inner(marionette_args=None, extra_prefs=None):
        md.extraPrefs = extra_prefs or {}
        args = md.prepareMarionettePort(marionette_args or {})
        prefs = dict(
            Preferences.read_prefs(os.path.join(md.profile.profile, "user.js"))
        )
        return md, args, prefs["marionette.port"]

    return inner


@pytest.fixture
def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture
def busy_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        s.listen()
        yield s.getsockname()[1]


def test_default_is_system_allocated(prepare_port):
    md, args, pref = prepare_port({"socket_timeout": 5})

    assert pref == 0
    assert args == {
        "port": 0,
        "profile_path": md.profile.profile,
        "socket_timeout": 5,
    }


def test_requested_port_is_set_in_profile(prepare_port, free_port):
    _, args, pref = prepare_port({"port": free_port})

    assert args["port"] == pref == free_port


def test_port_from_setpref_is_used_by_client(prepare_port, free_port):
    _, args, pref = prepare_port(extra_prefs={"marionette.port": free_port})

    assert args["port"] == pref == free_port


def test_busy_requested_port_falls_back(prepare_port, busy_port):
    _, args, pref = prepare_port({"port": busy_port})

    assert args["port"] == pref
    assert pref not in (0, busy_port)


def test_stale_port_file_is_removed(prepare_port):
    md, _, _ = prepare_port()
    port_file = os.path.join(md.profile.profile, "MarionetteActivePort")
    with open(port_file, "w") as f:
        f.write("2828")

    prepare_port()

    assert not os.path.exists(port_file)


if __name__ == "__main__":
    mozunit.main()
