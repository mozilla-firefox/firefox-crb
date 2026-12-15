# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os

from mozunit import main

from mozbuild.backend import get_backend_class
from mozbuild.backend.recursivemake import RecursiveMakeBackend
from mozbuild.test.backend.common import BackendTester


class TestHybridBackend(BackendTester):
    def test_dry_run(self):
        env, objs = self._emit("l10n-manifest-roots")
        backend = get_backend_class("FasterMake+RecursiveMake")(env)
        for b in backend._backends:
            if isinstance(b, RecursiveMakeBackend):
                b._directory_files_writer_count = 1
        backend.dry_run = True
        backend.consume(objs)

        written = [
            os.path.relpath(os.path.join(dirpath, f), env.topobjdir)
            for dirpath, _, filenames in os.walk(env.topobjdir)
            for f in filenames
        ]
        self.assertEqual(written, [])


if __name__ == "__main__":
    main()
