# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import json
import shutil
import sys
import tempfile
from pathlib import Path

from base_python_support import BasePythonSupport
from cmdline import FIREFOX_ANDROID_APPS
from logger.logger import RaptorLogger
from utils import bool_from_str

LOG = RaptorLogger(component="raptor-browsertime")

OVERRIDE_PREFIX = "condprof."
PROFILE_TEMPLATE_OPTION = "--firefox.profileTemplate"
BROWSER_START_OPTION = "--timeouts.browserStart"
# geckodriver pushes the profile to the device file by file inside this
# timeout, and a profile with a hundred origins takes minutes to push.
ANDROID_BROWSER_START_MS = 600000
PREF_FILES = ("prefs.js", "user.js")
TEMPLATE_EXTENSIONS_DIR = "extensions"


def _parse_json_object(value):
    """The dict a JSON object encodes, or None for anything else."""
    if isinstance(value, dict):
        return value
    try:
        parsed = json.loads(value)
    except (TypeError, ValueError):
        return None
    return parsed if isinstance(parsed, dict) else None


class BaseCondprofSupport(BasePythonSupport):
    """Runs a browsertime test in a conditioned profile built by condprof,
    serving the scenario's synthetic origins from a local HTTP server. A
    test's support script subclasses it; it is not used directly.

    The manifest selects the profile with `conditioned_profile` (the condprof
    scenario name) and `customization` (a customization name or JSON
    override). A manifest that includes subtests from another can add
    `customization_overrides`, a JSON object merged over each subtest's
    customization, for what differs by platform. `persistent_profile` makes
    browsertime run Firefox in the profile itself rather than in a copy made
    for every browser start, so state the scenario built survives across
    iterations.

    A scenario that declares `ORIGIN_PORT` and `ORIGIN_ROUTES` gets its
    `http://*.localhost:<port>` pages served for the duration of the test; on
    Android the port is reversed to the device and browsertime's start timeout
    is extended to cover pushing the profile to it.

    The command line overrides the manifest through raptor's generic
    passthrough: `--browsertime-arg condprof.scenario=NAME`,
    `--browsertime-arg condprof.customization=NAME_OR_JSON` and
    `--browsertime-arg headless=true`. A JSON customization is merged over the
    manifest's, with the command-line keys winning over both `customization`
    and `customization_overrides`; a bare name replaces it.
    """

    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        self.args = None
        self.scenario = None
        self.customization = "default"
        self.headless = False
        self.persistent_profile = False
        self.android = False
        self.reverse_ports = []
        self.origin_server = None
        self.profile_dir = None
        self.condprof_dir = None
        self._temp_dirs = []

    def __deepcopy__(self, memo):
        # The extra profiler run deep-copies the test; share this instance so
        # its command reuses the conditioned profile and server prepared for
        # the main run.
        return self

    def setup_test(self, test, args):
        super().setup_test(test, args)
        self.args = args
        self.android = args.app in FIREFOX_ANDROID_APPS
        self.scenario = test.get("conditioned_profile")
        self.customization = test.get("customization", "default")
        if test.get("customization_overrides"):
            self.customization = self._merge_customization(
                self.customization, test["customization_overrides"]
            )
        # On Android geckodriver pushes a copy of the template to the device,
        # so a host path in -profile would be meaningless.
        self.persistent_profile = (
            bool_from_str(test.get("persistent_profile", "false")) and not self.android
        )

        for option, value in self._user_overrides(args):
            if option == "headless":
                self.headless = value.lower() == "true"
            elif option == OVERRIDE_PREFIX + "scenario":
                self.scenario = value
            elif option == OVERRIDE_PREFIX + "customization":
                self.customization = self._merge_customization(
                    self.customization, value
                )

        if self.scenario is None:
            raise Exception(
                f"Test {test['name']} uses {type(self).__name__} but sets no "
                "`conditioned_profile` scenario"
            )

        from condprof.scenarii import get_origin_server

        self.origin_server = get_origin_server(self.scenario)
        if self.android and self.origin_server is not None:
            # PerftestAndroid.set_reverse_ports() reads reverse_ports before
            # modify_command() runs.
            self.reverse_ports = [self.origin_server.port]

    @staticmethod
    def _user_overrides(args):
        for user_arg in getattr(args, "browsertime_user_args", None) or []:
            option, _, value = user_arg.partition("=")
            yield option, value

    @staticmethod
    def _merge_customization(base, override):
        override_dict = _parse_json_object(override)
        if override_dict is None:
            return override
        base_dict = _parse_json_object(base)
        if base_dict is None:
            base_dict = {"customization": base}
        merged = dict(base_dict)
        merged.update(override_dict)
        return json.dumps(merged)

    def modify_command(self, cmd, test):
        self._strip_overrides(cmd)
        if self.condprof_dir is None:
            self.condprof_dir = self._get_conditioned_profile()
            self._temp_dirs.append(self.condprof_dir)
            if self.origin_server is not None:
                self.origin_server.start()
        # Every command starts from an untouched copy: the browser cycles of
        # one command share it on purpose, but the profiler run that follows
        # the main run must not inherit a profile the main run has already
        # recovered and shut down cleanly.
        self._prepare(cmd)
        self._point_at_profile(cmd)
        if self.android:
            self._extend_browser_start(cmd)

    @staticmethod
    def _strip_overrides(cmd):
        """Removes the condprof.* passthrough options, which are for this class
        rather than for browsertime."""
        index = 0
        while index < len(cmd):
            if cmd[index].startswith("--" + OVERRIDE_PREFIX):
                del cmd[index : index + (1 if "=" in cmd[index] else 2)]
            else:
                index += 1

    def _prepare(self, cmd):
        template = self._template_profile(cmd)
        self.profile_dir = str(Path(self._make_temp_dir(), "profile"))
        shutil.copytree(
            self.condprof_dir,
            self.profile_dir,
            ignore=shutil.ignore_patterns("lock"),
        )
        if template is not None:
            # Only raptor's prefs and sideloaded extensions are taken from its
            # profile. On CI that profile is built from another conditioned
            # profile (mozharness passes --conditioned-profile=settled), so
            # copying it whole would replace the storage, history and session
            # the scenario built with the settled profile's. Pref files are
            # appended rather than copied, since replacing prefs.js would drop
            # the prefs the conditioned profile persisted; the later user_pref
            # line wins when both set the same pref.
            extensions = Path(template, TEMPLATE_EXTENSIONS_DIR)
            if extensions.is_dir():
                shutil.copytree(
                    extensions,
                    Path(self.profile_dir, TEMPLATE_EXTENSIONS_DIR),
                    dirs_exist_ok=True,
                )
            for name in PREF_FILES:
                self._append_prefs(Path(template, name), Path(self.profile_dir, name))
        LOG.info(f"Conditioned test profile: {self.profile_dir}")

    @staticmethod
    def _append_prefs(source, target):
        if not source.exists():
            return
        with open(source) as src, open(target, "a") as dst:
            dst.write("\n")
            dst.write(src.read())

    def _make_temp_dir(self):
        path = tempfile.mkdtemp(prefix="raptor-condprof-")
        self._temp_dirs.append(path)
        return path

    @staticmethod
    def _template_profile(cmd):
        try:
            return cmd[cmd.index(PROFILE_TEMPLATE_OPTION) + 1]
        except (ValueError, IndexError):
            return None

    def _get_conditioned_profile(self):
        from condprof import patch  # noqa
        from condprof.runner import get_or_build_profile

        args = self.args
        geckodriver = args.browsertime_geckodriver or (
            "geckodriver.exe" if sys.platform.startswith("win") else "geckodriver"
        )
        return get_or_build_profile(
            self.scenario,
            self.customization,
            firefox=args.binary,
            geckodriver=geckodriver,
            target_dir=self._make_temp_dir(),
            device_name=args.device_name,
            visible=not self.headless,
        )

    def _point_at_profile(self, cmd):
        try:
            index = cmd.index(PROFILE_TEMPLATE_OPTION)
        except ValueError:
            cmd.extend([PROFILE_TEMPLATE_OPTION, self.profile_dir])
            return
        if self.persistent_profile:
            cmd[index : index + 2] = [f"--firefox.args=-profile={self.profile_dir}"]
        else:
            cmd[index + 1] = self.profile_dir

    @staticmethod
    def _extend_browser_start(cmd):
        try:
            index = cmd.index(BROWSER_START_OPTION)
        except ValueError:
            cmd.extend([BROWSER_START_OPTION, str(ANDROID_BROWSER_START_MS)])
            return
        cmd[index + 1] = str(max(int(cmd[index + 1]), ANDROID_BROWSER_START_MS))

    def clean_up(self):
        if self.origin_server is not None:
            self.origin_server.stop()
        while self._temp_dirs:
            shutil.rmtree(self._temp_dirs.pop(), ignore_errors=True)
        self.profile_dir = None
        self.condprof_dir = None
