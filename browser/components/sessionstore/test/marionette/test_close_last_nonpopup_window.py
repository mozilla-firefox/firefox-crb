# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import copy
import os
import sys

# add this directory to the path
sys.path.append(os.path.dirname(__file__))

from marionette_driver import Wait
from session_store_test_case import SessionStoreTestCase, inline

POPUP_FEATURES = "chrome,dialog=no,resizable,toolbar=no"


class TestCloseLastNonPopupWindow(SessionStoreTestCase):
    """
    Bug 597071 - When closing the last normal window while popup window(s)
    remain open, the session should stay alive and the normal window should
    be tracked as a closed window.
    """

    def setUp(self):
        super().setUp(
            startup_page=1,
            include_private=False,
            restore_on_demand=False,
            test_windows=set(),
        )

    def test_close_last_nonpopup_window(self):
        # Purge the list of closed windows.
        self.forget_closed_windows()

        normal_window = self.marionette.current_chrome_window_handle
        self.open_tabs(normal_window, (inline("normal window tab"),))

        popup_window = self.open_window_with_extra_options({}, features=POPUP_FEATURES)

        self.marionette.switch_to_window(normal_window)
        self.marionette.close_chrome_window()
        self.marionette.switch_to_window(popup_window)

        self.assertEqual(
            len(self.get_closed_windows()),
            1,
            msg="the normal window should be tracked as a closed window",
        )

        self.assertTrue(
            self.is_current_window_popup(),
            msg="the popup window should still be open",
        )
        self.assertEqual(
            len(self.marionette.chrome_window_handles),
            1,
            msg="the session should stay alive with only the popup window open",
        )

        # Cleanup.
        new_window = self.open_window_with_extra_options({})
        self.marionette.switch_to_window(popup_window)
        self.marionette.close_chrome_window()
        self.marionette.switch_to_window(new_window)
        self.forget_closed_windows()


class TestCloseLastRegularWindowWithPrivateWindow(SessionStoreTestCase):
    """
    Bug 1833007 - When the last regular window closes while a private window
    remains open, the next regular window should reopen the closed window.
    """

    def setUp(self):
        super().setUp(
            startup_page=3,
            include_private=False,
            restore_on_demand=False,
            test_windows=set(),
        )
        self.urls = [inline("first tab"), inline("second tab")]

    def open_private_window(self):
        private_window = self.open_window(private=True)
        with self.marionette.using_context("chrome"):
            current_window = self.marionette.current_chrome_window_handle
            self.marionette.switch_to_window(private_window)
            self.assertTrue(
                self.marionette.execute_script(
                    "return PrivateBrowsingUtils.isWindowPrivate(window);"
                ),
                msg="the window should be private",
            )
            self.marionette.switch_to_window(current_window)
        return private_window

    def close_regular_window_and_keep_private_window(self):
        regular_window = self.marionette.current_chrome_window_handle
        self.open_tabs(regular_window, self.urls)
        private_window = self.open_private_window()
        self.marionette.switch_to_window(regular_window)
        self.marionette.close_chrome_window()
        self.marionette.switch_to_window(private_window)
        return private_window

    def open_regular_window(self):
        new_window = self.open_window_with_extra_options({})
        self.marionette.switch_to_window(new_window)
        return new_window

    def get_last_window_reopened_events(self):
        self.wait_for_fog()
        return (
            self.marionette.execute_script(
                "return Glean.sessionRestore.lastWindowReopened.testGetValue();"
            )
            or []
        )

    def test_new_window_reopens_closed_window(self):
        self.forget_closed_windows()
        self.close_regular_window_and_keep_private_window()

        new_window = self.open_regular_window()
        self.wait_for_tab_urls(
            new_window,
            self.urls,
            "The new window should reopen every tab of the closed window",
        )
        self.assertEqual(
            len(self.get_closed_windows()),
            0,
            msg="the reopened window should not stay in the closed windows",
        )

        events = self.get_last_window_reopened_events()
        self.assertEqual(len(events), 1, "One event should be recorded")
        self.assertEqual(events[0]["extra"]["private_window_open"], "true")
        self.assertEqual(events[0]["extra"]["restored"], "all_tabs")

    def test_new_private_window_keeps_closed_window_to_reopen(self):
        self.forget_closed_windows()
        self.close_regular_window_and_keep_private_window()

        self.open_private_window()
        new_window = self.open_regular_window()
        self.wait_for_tab_urls(
            new_window,
            self.urls,
            "Opening a private window should not prevent the reopen",
        )

    def test_only_one_regular_window_reopens(self):
        self.forget_closed_windows()
        self.close_regular_window_and_keep_private_window()

        self.open_regular_window()
        self.assertEqual(len(self.get_closed_windows()), 0)

        # Open a second window. It must not reopen anything.
        self.open_regular_window()
        self.assertEqual(
            len(self.marionette.chrome_window_handles),
            3,
            msg="the private window and two regular windows should be open",
        )
        self.assertEqual(len(self.get_last_window_reopened_events()), 1)

    def test_undo_close_window_cancels_reopen(self):
        self.forget_closed_windows()
        first_window = self.marionette.current_chrome_window_handle
        self.open_tabs(first_window, (inline("older window"),))
        second_window = self.open_regular_window()
        self.open_tabs(second_window, self.urls)
        private_window = self.open_private_window()

        self.marionette.switch_to_window(first_window)
        self.marionette.close_chrome_window()
        self.marionette.switch_to_window(second_window)
        self.marionette.close_chrome_window()
        self.marionette.switch_to_window(private_window)
        self.assertEqual(len(self.get_closed_windows()), 2)

        current_windows = set(self.marionette.chrome_window_handles)
        self.marionette.execute_script("SessionStore.undoCloseWindow(0);")
        Wait(self.marionette).until(
            lambda mn: len(set(mn.chrome_window_handles) - current_windows) == 1,
            message="undoCloseWindow should open a window",
        )
        [reopened_window] = set(self.marionette.chrome_window_handles) - current_windows
        self.wait_for_tab_urls(reopened_window, self.urls, "undo should reopen")

        self.open_regular_window()
        self.assertEqual(
            len(self.get_closed_windows()),
            1,
            msg="the older closed window should not reopen after undo",
        )

    def test_last_window_close_granted_restores_pinned_tabs(self):
        """Sequence B: the private window closes after the regular window.

        This profile restored no session at startup, so only pinned tabs
        reopen. This is the same as when no private window was open."""
        self.forget_closed_windows()
        regular_window = self.marionette.current_chrome_window_handle
        self.open_tabs(regular_window, self.urls)
        self.marionette.execute_script("gBrowser.pinTab(gBrowser.tabs[1]);")
        private_window = self.open_private_window()
        self.marionette.switch_to_window(regular_window)
        self.marionette.close_chrome_window()
        self.marionette.switch_to_window(private_window)

        # The private window cannot close here, because Marionette needs a
        # window. Send the notification that its close sends.
        self.marionette.execute_script(
            'Services.obs.notifyObservers(null, "browser-lastwindow-close-granted");'
        )

        new_window = self.open_regular_window()
        self.wait_for_tab_urls(
            new_window, [self.urls[1]], "Only the pinned tab should reopen"
        )

        events = self.get_last_window_reopened_events()
        self.assertEqual(len(events), 1, "One event should be recorded")
        self.assertEqual(events[0]["extra"]["private_window_open"], "false")
        self.assertEqual(events[0]["extra"]["restored"], "pinned_tabs")

    def test_reopen_after_private_window_startup(self):
        """Case 3: Firefox starts with only a private window."""
        self.open_tabs(self.marionette.current_chrome_window_handle, self.urls)

        orig_args = copy.copy(self.marionette.instance.app_args)
        try:
            self.marionette.quit()
            self.marionette.instance.app_args.extend(["-private-window"])
            self.marionette.start_session()
            self.marionette.set_context("chrome")
            private_window = self.marionette.current_chrome_window_handle

            first_window = self.open_regular_window()
            self.wait_for_tab_urls(
                first_window,
                self.urls + ["about:blank"],
                "The first regular window should restore the deferred session",
            )

            self.marionette.close_chrome_window()
            self.marionette.switch_to_window(private_window)

            second_window = self.open_regular_window()
            self.wait_for_tab_urls(
                second_window,
                self.urls + ["about:blank"],
                "The second regular window should reopen the closed window",
            )
        finally:
            self.marionette.instance.app_args = orig_args
