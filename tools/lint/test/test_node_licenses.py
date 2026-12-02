# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import stat
import subprocess
import sys

import mozunit
import pytest
from conftest import build

LINTER = "node-licenses"


def remove_junctions(directory):
    for name in os.listdir(directory):
        path = os.path.join(directory, name)
        attributes = getattr(os.lstat(path), "st_file_attributes", 0)
        if attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            os.rmdir(path)
        elif name.startswith("@") and os.path.isdir(path):
            remove_junctions(path)


@pytest.fixture(scope="module", autouse=True)
def remove_node_modules_junctions():
    """On Windows, npm creates the "file:" dependencies of the root package.json
    as junctions with absolute targets. The checkout cache outlives the task
    and is moved for the next one, which leaves them dangling and breaks
    run-task's cleanup of that checkout (bug 2100249)."""
    yield
    node_modules = os.path.join(build.topsrcdir, "node_modules")
    if (
        sys.platform == "win32"
        and os.environ.get("MOZ_AUTOMATION")
        and os.path.isdir(node_modules)
    ):
        remove_junctions(node_modules)


@pytest.mark.skipif(sys.platform != "win32", reason="requires NTFS junctions")
def test_remove_junctions(tmp_path):
    target = tmp_path / "target"
    target.mkdir()
    (target / "file").write_text("data")
    node_modules = tmp_path / "node_modules"
    (node_modules / "@scope").mkdir(parents=True)
    (node_modules / "real").mkdir()
    for link in (node_modules / "plugin", node_modules / "@scope" / "pkg"):
        subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(link), str(target)],
            check=True,
            capture_output=True,
        )

    remove_junctions(str(node_modules))

    assert not os.path.lexists(node_modules / "plugin")
    assert not os.path.lexists(node_modules / "@scope" / "pkg")
    assert (node_modules / "real").is_dir()
    assert (target / "file").read_text() == "data"


def test_lint_unknown_license(lint, paths):
    results = lint(
        paths(os.path.join("bad", "package.json")),
        root=build.topsrcdir,
        skip_reinstall=True,
    )

    assert len(results) == 1
    assert results[0].level == "error"
    assert (
        "Included (sub-)dependency @mozilla/unknown-license@0.0.1 needs license UNKNOWN checking for acceptability"
        in results[0].message
    )
    assert "bad/package.json" in results[0].relpath
    assert results[0].lineno == 0


def test_lint_known_license(lint, paths):
    results = lint(
        paths(os.path.join("good", "package.json")),
        root=build.topsrcdir,
        skip_reinstall=True,
    )

    assert len(results) == 0


def test_lint_pnpm_vendored_tree(lint, paths):
    results = lint(
        paths(os.path.join("pnpm-vendored", "package.json")),
        root=build.topsrcdir,
    )

    assert len(results) == 0


def test_lint_pnpm_vendored_tree_unknown_license(lint, paths):
    results = lint(
        paths(os.path.join("pnpm-unknown", "package.json")),
        root=build.topsrcdir,
    )

    assert len(results) == 1
    assert results[0].level == "error"
    assert (
        "Included (sub-)dependency @mozilla/unknown-license@0.0.1 needs license UNKNOWN checking for acceptability"
        in results[0].message
    )
    assert "pnpm-unknown/package.json" in results[0].relpath
    assert results[0].lineno == 0


def test_lint_pnpm_vendored_tree_missing(lint, paths):
    results = lint(
        paths(os.path.join("pnpm-missing", "package.json")),
        root=build.topsrcdir,
    )

    assert len(results) == 1
    assert results[0].level == "error"
    assert "No node_modules to check for this package" in results[0].message
    assert "pnpm-missing/package.json" in results[0].relpath


if __name__ == "__main__":
    mozunit.main()
