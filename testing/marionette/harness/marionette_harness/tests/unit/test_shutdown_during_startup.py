# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

from marionette_harness import MarionetteTestCase


class TestShutdownDuringStartup(MarionetteTestCase):
    def setUp(self):
        super().setUp()

        # Use a new profile for each test, which is also the case for the
        # instance that gets started again in tearDown.
        self.marionette.quit(in_app=False, clean=True)

    def tearDown(self):
        # Discard the profile, which contains the quit preference.
        self.marionette.instance.close(clean=True)

        # Ensure to start a new session for clean-up
        self.marionette.start_session()

        super().tearDown()

    def quit_during_startup(self, topic):
        instance = self.marionette.instance
        instance.profile.set_preferences({
            "marionette.test.quit-on-topic": topic,
            # Turn a hanging shutdown into a crash to fail early.
            "toolkit.asyncshutdown.crash_timeout": 10000,
        })

        instance.start()
        runner = instance.runner

        returncode = runner.wait(timeout=self.marionette.shutdown_timeout)
        self.assertIsNotNone(
            returncode, f"Process still running after quit during '{topic}'"
        )
        self.assertEqual(
            runner.check_for_crashes(),
            0,
            f"Process crashed during shutdown at '{topic}'",
        )
        self.assertEqual(returncode, 0, f"Unexpected exit code for '{topic}'")

    def test_profile_after_change(self):
        self.quit_during_startup("profile-after-change")

    def test_final_ui_startup(self):
        self.quit_during_startup("final-ui-startup")

    def test_sessionstore_windows_restored(self):
        self.quit_during_startup("sessionstore-windows-restored")

    def test_browser_delayed_startup_finished(self):
        self.quit_during_startup("browser-delayed-startup-finished")

    def test_browser_idle_startup_tasks_finished(self):
        self.quit_during_startup("browser-idle-startup-tasks-finished")
