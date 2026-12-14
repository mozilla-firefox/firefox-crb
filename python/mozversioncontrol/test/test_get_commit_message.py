# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import mozunit

from mozversioncontrol import get_repository_object

TITLE = "Bug 123 - Change bar r=reviewer"
TRAILER = "Differential Revision: https://phabricator.services.mozilla.com/D456"

STEPS = {
    "hg": [
        f"""
        echo bar >> bar
        printf '%s\\n\\n%s\\n' "{TITLE}" "{TRAILER}" > ../msg
        hg commit -l ../msg
        """
    ],
    "git": [
        f"""
        echo bar >> bar
        git commit -am "{TITLE}" -m "{TRAILER}"
        """
    ],
    "jj": [
        f"""
        echo bar >> bar
        jj commit -m "{TITLE}" -m "{TRAILER}"
        """
    ],
}


def test_get_commit_message(repo):
    vcs = get_repository_object(repo.dir)
    repo.execute_next_step()

    assert vcs.get_commit_message().strip() == f"{TITLE}\n\n{TRAILER}"
    parent = {"hg": ".^", "git": "HEAD~1", "jj": "@--"}[repo.vcs]
    assert vcs.get_commit_message(parent).strip() == "Initial commit"


if __name__ == "__main__":
    mozunit.main()
