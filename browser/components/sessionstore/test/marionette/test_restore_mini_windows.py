# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import sys

# add this directory to the path
sys.path.append(os.path.dirname(__file__))

from marionette_driver import Wait, errors
from session_store_test_case import SessionStoreTestCase, inline

TAB_URLS = (
    inline("<div>first</div>"),
    inline("<div>full</div>"),
    inline("<div>cropped</div>"),
    inline("<div>last</div>"),
)


class MiniWindowsTestCase(SessionStoreTestCase):
    def setUp(self, startup_page):
        super().setUp(
            startup_page=startup_page,
            include_private=False,
            test_windows=set([TAB_URLS]),
        )
        self.marionette.execute_script(
            """
            Services.prefs.setBoolPref("browser.mini-window.enabled", true);
            """
        )

    def pop_mini_windows(self):
        """Pops the second tab into a full-tab mini window, then the third
        into a cropped one."""
        self.marionette.execute_script(
            """
            const { MiniWindowManager } = ChromeUtils.importESModule(
                "moz-src:///browser/components/miniwindow/MiniWindowManager.sys.mjs"
            );
            async function pop() {
                let [, full, cropped] = gBrowser.tabs;
                await MiniWindowManager.popTab(full, "test");
                let browser = cropped.linkedBrowser;
                await MiniWindowManager.popRegion(
                    cropped,
                    {
                        left: 0,
                        top: 0,
                        width: browser.clientWidth / 2,
                        height: browser.clientHeight / 2,
                        viewportLeft: 0,
                        viewportTop: 0,
                        viewportWidth: browser.clientWidth,
                        viewportHeight: browser.clientHeight,
                        fullZoom: browser.fullZoom,
                    },
                    "test"
                );
            }
            return pop();
            """
        )

    def get_saved_window(self):
        """Returns the window state written to disk by the last quit."""
        return self.marionette.execute_script(
            """
            const { SessionFile } = ChromeUtils.importESModule(
                "moz-src:///browser/components/sessionstore/SessionFile.sys.mjs"
            );
            async function read() {
                // The file is renamed once this session first writes its own.
                let state;
                try {
                    state = await IOUtils.readJSON(SessionFile.Paths.clean, {
                        decompress: true,
                    });
                } catch (e) {
                    state = await IOUtils.readJSON(SessionFile.Paths.cleanBackup, {
                        decompress: true,
                    });
                }
                return state.windows[0];
            }
            return read();
            """
        )

    def get_restored_state(self):
        """Returns the URLs of the open mini windows and of their origin
        window's tabs."""
        return self.marionette.execute_script(
            """
            const { MiniWindowManager } = ChromeUtils.importESModule(
                "moz-src:///browser/components/miniwindow/MiniWindowManager.sys.mjs"
            );
            let minis = [...MiniWindowManager._miniwindows];
            return {
                minis: minis.map(mini => mini.browser?.currentURI.spec),
                origin: minis[0]?.originWin.gBrowser.tabs.map(
                    tab => tab.linkedBrowser.currentURI.spec
                ),
            };
            """
        )

    def wait_for_restored_mini_window(self):
        expected = {
            "minis": [TAB_URLS[1]],
            "origin": [TAB_URLS[0], TAB_URLS[2], TAB_URLS[3]],
        }
        try:
            Wait(self.marionette, timeout=20).until(
                lambda _: self.get_restored_state() == expected
            )
        except errors.TimeoutException:
            pass
        self.assertEqual(
            self.get_restored_state(),
            expected,
            msg="The full-tab mini window reopens, and the cropped one is "
            "restored as a tab where it was",
        )


class TestRestoreMiniWindowsAutomatically(MiniWindowsTestCase):
    def setUp(self):
        super().setUp(startup_page=3)

    def test_quit_saves_mini_windows(self):
        self.wait_for_windows(
            self.all_windows, "Not all requested windows have been opened"
        )
        self.pop_mini_windows()
        self.assertEqual(
            len(self.marionette.chrome_window_handles),
            2 + 1,
            msg="Both mini windows are open",
        )

        self.marionette.quit()
        self.marionette.start_session()
        self.marionette.set_context("chrome")

        saved = self.get_saved_window()
        self.assertEqual(
            [
                (
                    tab["entries"][tab["index"] - 1]["url"],
                    tab.get("miniWindow", {}).get("cropped"),
                )
                for tab in saved["tabs"]
            ],
            [
                (TAB_URLS[0], None),
                (TAB_URLS[1], False),
                (TAB_URLS[2], True),
                (TAB_URLS[3], None),
            ],
            msg="The mini windows are saved in place as tabs of their origin window",
        )

        self.wait_for_restored_mini_window()


class TestRestoreMiniWindowsManually(MiniWindowsTestCase):
    def setUp(self):
        super().setUp(startup_page=1)

    def test_restore_last_session_manually(self):
        self.wait_for_windows(
            self.all_windows, "Not all requested windows have been opened"
        )
        self.pop_mini_windows()
        self.marionette.execute_script(
            """
            Services.prefs.setBoolPref(
                "browser.sessionstore.persist_closed_tabs_between_sessions",
                true
            );
            """
        )

        self.marionette.quit()
        self.marionette.start_session()
        self.marionette.set_context("chrome")

        closed = self.marionette.execute_script(
            """
            const { SessionStore } = ChromeUtils.importESModule(
                "moz-src:///browser/components/sessionstore/SessionStore.sys.mjs"
            );
            return SessionStore.promiseAllWindowsRestored.then(() =>
                SessionStore.getClosedTabData().map(
                    ({ state }) => state.entries[state.index - 1].url
                )
            );
            """
        )
        self.assertEqual(
            set(closed),
            set(TAB_URLS),
            msg="The mini windows are listed as recently closed tabs too",
        )

        self.marionette.execute_script(
            """
            const { SessionStore } = ChromeUtils.importESModule(
                "moz-src:///browser/components/sessionstore/SessionStore.sys.mjs"
            );
            SessionStore.restoreLastSession();
            """
        )
        self.wait_for_restored_mini_window()
