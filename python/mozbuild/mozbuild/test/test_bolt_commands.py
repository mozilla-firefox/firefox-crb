# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import shutil
from types import SimpleNamespace

import mozpack.path as mozpath
import pytest
from mach.registrar import Registrar
from mozunit import main


@pytest.fixture(scope="module")
def bolt_commands():
    if "post-build" not in Registrar.categories:
        Registrar.register_category("post-build", "post-build", "post-build")
    from mozbuild import bolt_commands

    return bolt_commands


def command_context(tmp_path, substs=None):
    return SimpleNamespace(
        virtualenv_manager=SimpleNamespace(python_path="python"),
        topsrcdir=str(tmp_path / "src"),
        topobjdir=str(tmp_path / "obj"),
        substs=substs or {"MOZ_APP_NAME": "firefox", "MOZ_BOLT": "1"},
    )


def make_firefox(directory):
    directory.mkdir(parents=True)
    (directory / "firefox").write_text("")
    (directory / "libxul.so").write_text("libxul")


def test_build_paths(bolt_commands, tmp_path):
    make_firefox(tmp_path / "obj" / "dist" / "bin")
    bolt = bolt_commands.Bolt(command_context(tmp_path))
    dist = mozpath.join(tmp_path, "obj", "dist")
    assert bolt.libxul == mozpath.join(dist, "bin", "libxul.so")
    assert bolt.workdir == mozpath.join(dist, "bolt")
    assert bolt.check()


def test_binary_paths(bolt_commands, tmp_path):
    make_firefox(tmp_path / "firefox")
    bolt = bolt_commands.Bolt(
        command_context(tmp_path, {}), str(tmp_path / "firefox" / "firefox")
    )
    firefox = mozpath.join(tmp_path, "firefox")
    assert bolt.libxul == mozpath.join(firefox, "libxul.so")
    assert bolt.workdir == mozpath.join(firefox, "bolt")
    assert not bolt.check()
    assert bolt.check(need_bolt_build=False)


def test_train_restores_libxul(bolt_commands, tmp_path, monkeypatch):
    make_firefox(tmp_path / "firefox")
    bolt = bolt_commands.Bolt(
        command_context(tmp_path, {}), str(tmp_path / "firefox" / "firefox")
    )
    bolt.check(need_bolt_build=False)
    monkeypatch.setattr(bolt, "strip", shutil.copy)

    def failing_bolt(*args):
        raise Exception("llvm-bolt failed")

    monkeypatch.setattr(bolt, "bolt", failing_bolt)
    with pytest.raises(Exception, match="llvm-bolt failed"):
        bolt_commands._train(bolt, None, [])
    assert (tmp_path / "firefox" / "libxul.so").read_text() == "libxul"
    assert not os.path.exists(bolt.original)
    assert not os.path.exists(bolt.binary + "-bolt-training")


@pytest.mark.parametrize(
    "args,expected",
    (
        (None, []),
        (["--", "-no-threads"], ["-no-threads"]),
        (["-no-threads"], ["-no-threads"]),
    ),
)
def test_llvm_bolt_args(bolt_commands, args, expected):
    assert bolt_commands._llvm_bolt_args(args) == expected


if __name__ == "__main__":
    main()
