# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import json
import os
import subprocess
import sys
import time

# add this directory to the path
sys.path.append(os.path.dirname(__file__))
from session_store_test_case import SessionStoreTestCase

FINAL_WRITE_CHECKPOINT = "sessionstore-final-state-write-complete"


class TestReceivePushMessagesSession(SessionStoreTestCase):
    def setUp(self, startup_page=1):
        super().setUp(
            startup_page=startup_page,
            include_private=False,
            resume_from_crash=True,
        )

    def run_push_run(self, mark_clean_pref=True):
        """Starts Firefox with --receive-push-messages on the profile, which
        opens no window, and waits for it to exit."""
        profile = self.marionette.instance.profile
        profile.set_preferences(
            {
                "dom.push.enabled": True,
                "dom.push.connection.enabled": True,
                "dom.push.serverURL": "ws://127.0.0.1:9/",
                "app.backgroundNotifications.receivePushMessages.perMessageTimeoutMs": 1000,
                "app.backgroundNotifications.receivePushMessages.totalTimeoutMs": 5000,
                "browser.sessionstore.markCleanAfterReceivePushMessages": mark_clean_pref,
            },
            filename="user.js",
        )
        subprocess.run(
            [
                self.marionette.instance.binary,
                "--receive-push-messages",
                "-no-remote",
                "-profile",
                profile.profile,
            ],
            check=True,
            timeout=120,
        )
        self.wait_for_profile_unlock(profile.profile)

    def wait_for_profile_unlock(self, profile_path, timeout=120):
        """The launched process can hand over to a process it starts itself, so
        wait until nothing holds the profile lock."""
        lock = os.path.join(profile_path, "parent.lock")
        deadline = time.time() + timeout
        time.sleep(2)
        while time.time() < deadline:
            try:
                with open(lock, "a"):
                    return
            except PermissionError:
                time.sleep(0.5)
        self.fail("The push run did not release the profile")

    def remove_final_write_checkpoint(self):
        path = os.path.join(
            self.marionette.instance.profile.profile, "sessionCheckpoints.json"
        )
        with open(path) as f:
            checkpoints = json.load(f)
        self.assertIn(FINAL_WRITE_CHECKPOINT, checkpoints)
        del checkpoints[FINAL_WRITE_CHECKPOINT]
        with open(path, "w") as f:
            json.dump(checkpoints, f)

    def quit_and_run_push_run(self, crash=False, mark_clean_pref=True):
        self.wait_for_windows(
            self.all_windows, "Not all requested windows have been opened"
        )
        self.marionette.quit()
        if crash:
            self.remove_final_write_checkpoint()
        self.run_push_run(mark_clean_pref)
        self.marionette.start_session()
        self.marionette.set_context("chrome")

    def previous_session_crashed(self):
        return self.marionette.execute_async_script(
            """
            let [resolve] = arguments;
            const { SessionStartup } = ChromeUtils.importESModule(
                "moz-src:///browser/components/sessionstore/SessionStartup.sys.mjs"
            );
            SessionStartup.onceInitialized.then(() =>
                resolve(SessionStartup.previousSessionCrashed)
            );
            """
        )

    def test_clean_quit_then_push_run(self):
        self.quit_and_run_push_run()
        self.assertFalse(
            self.previous_session_crashed(),
            "A push run after a clean quit should not look like a crash",
        )
        self.assertEqual(
            len(self.marionette.window_handles),
            1,
            "about:sessionrestore should not have opened a tab",
        )

    def test_crash_then_push_run(self):
        self.quit_and_run_push_run(crash=True)
        self.assertTrue(
            self.previous_session_crashed(),
            "A push run should not hide a real crash",
        )

    def test_pref_off_then_push_run(self):
        self.quit_and_run_push_run(mark_clean_pref=False)
        self.assertTrue(
            self.previous_session_crashed(),
            "With the pref off, a push run should look like a crash",
        )


class TestReceivePushMessagesRestore(TestReceivePushMessagesSession):
    def setUp(self):
        super().setUp(startup_page=3)

    def test_clean_quit_then_push_run(self):
        self.quit_and_run_push_run()
        self.wait_for_windows(
            self.test_windows,
            "Windows from before the push run should have been restored",
        )

    test_crash_then_push_run = None
    test_pref_off_then_push_run = None
