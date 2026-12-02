# Any copyright is dedicated to the Public Domain.
# https://creativecommons.org/publicdomain/zero/1.0/

import platform
from pathlib import Path
from shutil import copyfile

import pytest
from auto_fxui.browser_object import Navigation
from auto_fxui.page_object import AboutPrefs
from selenium.webdriver import Firefox

TEST_PAGE_TITLE = "Home - Oregon State Parks"
DATA_DIR = Path(__file__).resolve().parents[2] / "data"
MACOS_MAJOR = int(platform.mac_ver()[0].split(".")[0] or 0)

# Directory service key and subfolders Firefox reads Chrome data from,
# as in ChromeMigrationUtils.getDataPath().
CHROME_LOCATIONS = {
    "Windows": ("LocalAppData", ("Google", "Chrome", "User Data")),
    "Darwin": ("ULibDir", ("Application Support", "Google", "Chrome")),
    "Linux": ("Home", (".config", "google-chrome")),
}

# Same override as registerFakePath() in Firefox's migration tests. Returns the
# folder the Chrome migrator will import from.
REDIRECT_CHROME_DATA = """
const [key, path] = arguments;
const dirsvc = Services.dirsvc.QueryInterface(Ci.nsIProperties);
try {
  dirsvc.undefine(key);
} catch (e) {}
const dir = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
dir.initWithPath(path);
dirsvc.set(key, dir);
const { MigrationUtils } = ChromeUtils.importESModule(
  "moz-src:///browser/components/migration/MigrationUtils.sys.mjs"
);
return MigrationUtils.getMigrator("chrome").then(migrator =>
  migrator._getChromeUserDataPathIfExists()
);
"""


@pytest.fixture()
def test_case():
    return "2084639"


@pytest.fixture()
def hard_quit():
    return True


@pytest.fixture()
def add_to_prefs_list():
    return [
        ("browser.migrate.chrome.get_permissions.enabled", True),
        ("devtools.chrome.enabled", True),
        ("devtools.debugger.remote-enabled", True),
    ]


@pytest.fixture()
def chrome_bookmarks(driver: Firefox, sys_platform, tmp_path):
    """Create fake Chrome data in tmp_path and point Firefox's Chrome import at it."""
    key, subfolders = CHROME_LOCATIONS[sys_platform]
    chrome_root = tmp_path.joinpath(*subfolders)
    profile = chrome_root / "Default"
    profile.mkdir(parents=True)
    copyfile(DATA_DIR / "Chrome_Local_State", chrome_root / "Local State")
    copyfile(DATA_DIR / "Chrome_Bookmarks", profile / "Bookmarks")
    for name in ("History", "Cookies"):
        (profile / name).touch()

    # Redirect only this Firefox session, so the real Chrome profile is never read.
    with driver.context(driver.CONTEXT_CHROME):
        import_path = driver.execute_script(REDIRECT_CHROME_DATA, key, str(tmp_path))
    assert import_path and Path(import_path) == chrome_root, (
        f"Chrome import would read {import_path}, not {chrome_root}"
    )


# Firefox's MigratorBase.needsFolderSelectionToReadData() turns this on for macOS 26+.
@pytest.mark.skipif(
    MACOS_MAJOR >= 26,
    reason="macOS 26+ needs the user to pick Chrome's folder in a file picker",
)
@pytest.mark.usefixtures("chrome_bookmarks")
def test_chrome_bookmarks_imported(driver: Firefox, sys_platform):
    about_prefs = AboutPrefs(driver, category="General")
    about_prefs.open()
    about_prefs.import_bookmarks("Chrome", sys_platform)

    toolbar = Navigation(driver)
    toolbar.confirm_bookmark_exists(TEST_PAGE_TITLE)
