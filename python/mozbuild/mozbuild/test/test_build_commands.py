# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import logging
import unittest
from unittest import mock

import mozunit
from mach.registrar import Registrar

# The commands register in these categories when the module is imported.
for category in ("build", "post-build"):
    if category not in Registrar.categories:
        Registrar.register_category(category, category, category)

from mozbuild import build_commands  # noqa: E402


class TestBuildPgoTargets(unittest.TestCase):
    def _build(self, what):
        context = mock.MagicMock(substs={})
        context.log_manager.terminal_handler.level = logging.INFO
        with mock.patch.object(
            build_commands, "MozconfigLoader"
        ) as loader, mock.patch.object(build_commands, "_set_priority"):
            loader.return_value.read_mozconfig.return_value = {
                "configure_args": ["MOZ_PGO=1"]
            }
            build_commands.build(context, what=what)
        return context._spawn.return_value.build

    def test_build_pgo_build_target(self):
        build = self._build(["package"])
        self.assertEqual(build.call_count, 1)
        self.assertEqual(build.call_args.kwargs["what"], ["package"])
        self.assertEqual(build.call_args.kwargs["append_env"], {"MOZ_PROFILE_USE": "1"})

    def test_build_pgo_other_target(self):
        with self.assertRaisesRegex(Exception, "Cannot specify targets"):
            self._build(["package", "faster"])


if __name__ == "__main__":
    mozunit.main()
