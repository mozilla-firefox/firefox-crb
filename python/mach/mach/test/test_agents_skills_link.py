# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this file,
# You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import sys

import pytest
from mach_initialize import link_agents_skills
from mozunit import main


def _make_skills(topsrcdir):
    skills = topsrcdir / ".claude" / "skills"
    skills.mkdir(parents=True)
    (skills / "README.md").write_text("skills")
    return skills


def test_link_agents_skills(tmp_path):
    skills = _make_skills(tmp_path)
    link_agents_skills(str(tmp_path))
    assert os.path.samefile(tmp_path / ".agents" / "skills", skills)
    assert (tmp_path / ".agents" / "skills" / "README.md").read_text() == "skills"


@pytest.mark.skipif(sys.platform != "win32", reason="junctions are Windows only")
def test_link_agents_skills_moved_junction(tmp_path, monkeypatch):
    def no_symlink(*args, **kwargs):
        raise OSError

    monkeypatch.setattr(os, "symlink", no_symlink)
    _make_skills(tmp_path / "a")
    link_agents_skills(str(tmp_path / "a"))
    (tmp_path / "a").rename(tmp_path / "b")
    link_agents_skills(str(tmp_path / "b"))
    assert os.path.samefile(
        tmp_path / "b" / ".agents" / "skills", tmp_path / "b" / ".claude" / "skills"
    )


def test_link_agents_skills_no_skills(tmp_path):
    link_agents_skills(str(tmp_path))
    assert not os.path.lexists(tmp_path / ".agents")


def test_link_agents_skills_directory_exists(tmp_path, capsys):
    skills = _make_skills(tmp_path)
    agents_skills = tmp_path / ".agents" / "skills"
    agents_skills.mkdir(parents=True)
    (agents_skills / "mine.md").write_text("mine")
    link_agents_skills(str(tmp_path))
    assert (agents_skills / "mine.md").read_text() == "mine"
    assert capsys.readouterr().err == (
        f"Move the contents of {agents_skills} out of it so mach can link it to "
        f"{skills}.\n"
    )


if __name__ == "__main__":
    main()
