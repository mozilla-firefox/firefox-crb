import importlib
import os
import sys

import mozunit
import pytest

here = os.path.abspath(os.path.dirname(__file__))
raptor_dir = os.path.join(os.path.dirname(here), "raptor")
sys.path.insert(0, raptor_dir)

import verify_setup


def test_raptor_modules_lists_modules_and_packages():
    modules = set(verify_setup.raptor_modules())

    assert "perftest" in modules
    assert "raptor" in modules
    assert "browsertime" in modules
    assert "browsertime.base" in modules
    assert "verify_setup" in modules
    assert "tests" not in modules
    assert "perfdocs" not in modules


def test_package_modules_walks_subpackages():
    modules = list(verify_setup.package_modules("condprof"))

    assert modules[0] == "condprof"
    assert "condprof.client" in modules
    assert "condprof.util" in modules


@pytest.mark.parametrize(
    "name,skipped",
    [
        ("verify_setup", True),
        ("condprof.main", True),
        ("condprof.tests", True),
        ("condprof.tests.test_client", True),
        ("condprof.client", False),
        ("condprof.mainline", False),
        ("perftest", False),
    ],
)
def test_is_skipped(name, skipped):
    assert verify_setup.is_skipped(name) is skipped


def test_try_import_records_failures(monkeypatch):
    def fake_import(name):
        if name == "broken":
            raise ModuleNotFoundError("No module named 'arsenic'")
        if name == "exits":
            raise SystemExit(1)

    monkeypatch.setattr(importlib, "import_module", fake_import)

    failures = []
    verify_setup.try_import("fine", failures)
    verify_setup.try_import("broken", failures)
    verify_setup.try_import("exits", failures)
    verify_setup.try_import("condprof.main", failures)

    assert [name for name, _ in failures] == ["broken", "exits"]
    assert "No module named 'arsenic'" in failures[0][1]


def test_main_fails_when_an_import_fails(monkeypatch, capsys):
    monkeypatch.setattr(verify_setup, "raptor_modules", lambda: iter(["perftest"]))
    monkeypatch.setattr(verify_setup, "HARNESS_PACKAGES", ("not_a_real_package",))

    assert verify_setup.main() == 1

    out = capsys.readouterr().out
    assert "cannot import not_a_real_package" in out
    assert "cannot import perftest" not in out


def test_main_does_not_count_skipped_modules(monkeypatch, capsys):
    monkeypatch.setattr(
        verify_setup, "raptor_modules", lambda: iter(["perftest", "verify_setup"])
    )
    monkeypatch.setattr(verify_setup, "HARNESS_PACKAGES", ())

    assert verify_setup.main() == 0
    assert "all 1 modules imported" in capsys.readouterr().out


def test_main_passes_when_all_imports_work(monkeypatch, capsys):
    monkeypatch.setattr(verify_setup, "raptor_modules", lambda: iter(["perftest"]))
    monkeypatch.setattr(verify_setup, "HARNESS_PACKAGES", ())

    assert verify_setup.main() == 0
    assert "all 1 modules imported" in capsys.readouterr().out


if __name__ == "__main__":
    mozunit.main()
