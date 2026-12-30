# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Script that launches profiles creation."""

import asyncio
import os
import shutil
from pathlib import Path

import mozversion

from condprof.android import AndroidEnv
from condprof.changelog import Changelog
from condprof.client import ProfileNotFoundError, read_changelog
from condprof.creator import ProfileCreator
from condprof.customization import find_customization, get_customizations
from condprof.desktop import DesktopEnv
from condprof.scenarii import scenarii
from condprof.util import extract_from_dmg, get_current_platform, logger


class Runner:
    def __init__(
        self,
        profile,
        firefox,
        geckodriver,
        archive,
        device_name,
        strict,
        force_new,
        visible,
        skip_logs=False,
        remote_test_root=None,
    ):
        self.force_new = force_new
        self.profile = profile
        self.geckodriver = geckodriver
        self.archive = archive
        self.device_name = device_name
        self.strict = strict
        self.visible = visible
        self.skip_logs = skip_logs
        self.remote_test_root = remote_test_root
        self.env = {}
        # unpacking a dmg
        # XXX do something similar if we get an apk (but later)
        # XXX we want to do
        #   adb install -r target.apk
        #   and get the installed app name
        if firefox is not None and firefox.endswith("dmg"):
            target = str(Path(firefox).parent / "firefox.app")
            extract_from_dmg(firefox, target)
            firefox = str(Path(target, "Contents", "MacOS", "firefox"))
        self.firefox = firefox
        self.android = self.firefox is not None and self.firefox.startswith(
            "org.mozilla"
        )

    def prepare(self, scenario, customization):
        self.scenario = scenario
        self.customization = customization

        # early checks to avoid extra work
        if self.scenario != "all" and self.scenario not in scenarii:
            raise OSError(f"Cannot find scenario {self.scenario!r}")

        self.scenarios = list(scenarii) if self.scenario == "all" else [self.scenario]
        if self.customization != "all":
            # A JSON customization without a base resolves against each
            # scenario's DEFAULT_CUSTOMIZATION, so only the scenarios that
            # declare one can build it.
            self.scenarios = [
                s
                for s in self.scenarios
                if find_customization(self.customization, scenario=s)[0]
            ]
            if not self.scenarios:
                raise OSError(f"Cannot find customization {self.customization!r}")

        if not self.android and self.firefox is not None:
            logger.info("Verifying Desktop Firefox binary")
            # we want to verify we do have a firefox binary
            # XXX so lame
            if not Path(self.firefox).exists():
                if "MOZ_FETCHES_DIR" in os.environ:
                    target = str(Path(os.environ["MOZ_FETCHES_DIR"], self.firefox))
                    if Path(target).exists():
                        self.firefox = target

            if not Path(self.firefox).exists():
                raise OSError(f"Cannot find {self.firefox}")

            mozversion.get_version(self.firefox)

        logger.info(os.environ)
        if self.archive:
            self.archive = os.path.abspath(self.archive)  # noqa: PTH100
            logger.info(f"Archives directory is {self.archive}")
            Path(self.archive).mkdir(parents=True, exist_ok=True)

        if (
            shutil.which(self.geckodriver) is None
            and not Path(self.geckodriver).exists()
        ):
            raise OSError(f"Cannot find {self.geckodriver}")

        # Changelog needs a directory path, so a build without an archive
        # (get_or_build_profile) has none; its users check for None.
        self.changelog = Changelog(self.archive) if self.archive else None
        if not self.skip_logs and self.archive:
            try:
                if self.android:
                    app = self.firefox.split("org.mozilla.")[-1]
                    plat = f"{self.device_name}-{app}"
                else:
                    plat = get_current_platform()
                self.changelog = read_changelog(plat)
                logger.info("Got the changelog from TaskCluster")
            except ProfileNotFoundError:
                logger.info("changelog not found on TaskCluster, creating a local one.")

    def _create_env(self):
        if self.android:
            klass = AndroidEnv
        else:
            klass = DesktopEnv

        return klass(
            self.profile, self.firefox, self.geckodriver, self.archive, self.device_name
        )

    def display_error(self, scenario, customization):
        logger.error(f"{scenario} x {customization} failed.", exc_info=True)
        # TODO: this might avoid the exceptions that slip through in automation
        # if self.strict:
        #     raise

    async def one_run(self, scenario, customization):
        """Runs one single conditioned profile.

        Create an instance of the environment and run the ProfileCreator.
        """
        self.env = self._create_env()
        return await ProfileCreator(
            scenario,
            customization,
            self.archive,
            self.changelog,
            self.force_new,
            self.env,
            skip_logs=self.skip_logs,
            remote_test_root=self.remote_test_root,
        ).run(not self.visible)

    async def run_all(self):
        """Runs the conditioned profile builders"""
        # this is the loop that generates all combinations of profile
        # for the current platform when "all" is selected
        res = []
        failures = 0
        for scenario in self.scenarios:
            if self.customization != "all":
                try:
                    res.append(await self.one_run(scenario, self.customization))
                except Exception:
                    failures += 1
                    self.display_error(scenario, self.customization)
            else:
                for customization in get_customizations():
                    logger.info(f"Customization {customization}")
                    try:
                        res.append(await self.one_run(scenario, customization))
                    except Exception:
                        failures += 1
                        self.display_error(scenario, customization)

        return failures, [one_res for one_res in res if one_res]

    def save(self):
        if not self.skip_logs and self.changelog:
            self.changelog.save(self.archive)


def run(  # noqa: PLR0913
    archive,
    firefox=None,
    scenario="all",
    profile=None,
    customization="all",
    visible=False,
    archives_dir="/tmp/archives",
    force_new=False,
    strict=True,
    geckodriver="geckodriver",
    device_name=None,
    skip_logs=False,
):
    runner = Runner(
        profile,
        firefox,
        geckodriver,
        archive,
        device_name,
        strict,
        force_new,
        visible,
        skip_logs=skip_logs,
    )

    runner.prepare(scenario, customization)
    loop = asyncio.new_event_loop()

    try:
        failures, results = loop.run_until_complete(runner.run_all())
        logger.info(f"Saving changelog in {archive}")
        runner.save()
        if failures > 0:
            raise Exception("At least one scenario failed")
    except Exception as e:
        raise e
    finally:
        loop.close()


def get_or_build_profile(
    scenario,
    customization,
    firefox,
    geckodriver,
    target_dir,
    device_name=None,
    visible=False,
    remote_test_root=None,
    use_cache=True,
):
    """Returns a directory holding the conditioned profile for the scenario
    and customization.

    A profile found in the local cache is extracted into target_dir. Otherwise
    one is built now, saved to the cache, and returned where the runner left
    it.
    """
    from condprof.client import get_profile, save_profile_to_cache

    if firefox is not None and firefox.startswith("org.mozilla"):
        app = firefox.split("org.mozilla.")[-1]
        platform = app if device_name is None else f"{device_name}-{app}"
    else:
        platform = get_current_platform()

    if use_cache:
        try:
            return get_profile(
                target_dir, platform, scenario, customization, run_local=True
            )
        except ProfileNotFoundError:
            logger.info("No cached profile found, building one")

    runner = Runner(
        profile=None,
        firefox=firefox,
        geckodriver=geckodriver,
        archive=None,
        device_name=device_name,
        strict=True,
        force_new=True,
        visible=visible,
        skip_logs=True,
        remote_test_root=remote_test_root,
    )
    runner.prepare(scenario, customization)
    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(runner.one_run(scenario, customization))
    except Exception as e:
        # An incompatible geckodriver ahead of the build's on PATH (often the
        # system one) otherwise fails deep inside condprof with no hint of the
        # real cause.
        if "binary is not a Firefox executable" in str(e):
            raise Exception(
                "Geckodriver rejected the Firefox binary. Ensure the geckodriver "
                "built alongside your Firefox binary is first on PATH (it lives "
                "under the objdir's Rust target directory), or pass its path "
                "explicitly."
            ) from e
        raise
    finally:
        loop.close()

    if not Path(runner.env.profile).is_dir():
        raise Exception(
            f"No {scenario} profile was built: the customization skips this "
            "scenario or platform"
        )
    if use_cache:
        save_profile_to_cache(runner.env.profile, platform, scenario, customization)
    return runner.env.profile
