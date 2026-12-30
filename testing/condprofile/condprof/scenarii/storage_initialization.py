# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Condprofile scenario that populates origins for storage initialization tests.

Creates N origins (each with its own synthetic hostname) and writes data via
localStorage, IndexedDB, Cache API or OPFS from a chrome script. On desktop
the profile also gets a visit and a tab per origin, so a test startup restores
a session. The raptor test navigates to one of the origins, served from
ORIGIN_ROUTES.

`flush_fraction` writes back the quota manager metadata of only that leading
fraction of the origins, through one explicit flush round, and leaves the
rest dirty. The build prefs must then disable the periodic flush
(`dom.quotaManager.originMetadataFlushCheckIntervalMs` well above the step's
duration), or it would flush the rest before the kill.

`dirty_shutdown` kills the browser process instead of letting the step end
with a clean shutdown. `true` (or "after_write") kills once the writes are
done. "during_shutdown" asks the browser to quit and kills it `kill_delay_ms`
later, while its shutdown is in progress; it only means something together
with a `pauseOnIOThreadMs` pref that holds the shutdown longer than
`kill_delay_ms`.
"""

import asyncio
import base64
import hashlib
import json
import math
import os
from pathlib import Path

DEFAULT_CUSTOMIZATION = "qm_init"
ORIGIN_PORT = 8771

DIRTY_SHUTDOWN_MODES = ("after_write", "during_shutdown")
DEFAULT_KILL_DELAY_MS = 10000

LS_BODY = b"""
<!doctype html>
<head>
<meta charset="utf-8">
<title>LocalStorage Variant</title>
<script>
function trySetItem() {
    try {
        localStorage.setItem("wait", "0");
        localStorage.setItem("now", String(Date.now()));
    } catch (e) { console.warn(e); }
}
</script>
</head>
<body onload="trySetItem()">
</body>
"""

IDB_BODY = b"""
<!doctype html>
<head>
<meta charset="utf-8">
<title>IndexedDB Variant</title>
<script>
async function trySetItem() {
    await new Promise((resolve, reject) => {
        const request = indexedDB.open('now', 1);
        request.onupgradeneeded = (event) => {
            const db = event.target.result;
            const objectStore = db.createObjectStore('now', { keyPath: 'id' });
            objectStore.put({ id: 'now', value: String(Date.now()) });
        };
        request.onsuccess = () => {
            resolve();
        };
        request.onerror = () => {
            reject(request.error);
        };
    }).catch((e) => { console.warn(e); });
}
</script>
</head>
<body onload="trySetItem()">
</body>
"""

CACHE_BODY = b"""
<!doctype html>
<head>
<meta charset="utf-8">
<title>Cache API Variant</title>
<script>
async function trySetItem() {
  try {
    const cache = await caches.open('now');
    await cache.put('/now', new Response(String(Date.now())));
  } catch (e) { console.warn(e); }
}
</script>
</head>
<body onload="trySetItem()">
</body>
"""

FS_BODY = b"""
<!doctype html>
<head>
<meta charset="utf-8">
<title>OPFS Variant</title>
<script>
async function trySetItem() {
  try {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('now', { create: true });
    const writable = await handle.createWritable();
    await writable.write(String(Date.now()));
    await writable.close();
  } catch (e) { console.warn(e); }
}
</script>
</head>
<body onload="trySetItem()">
</body>
"""

ORIGIN_ROUTES = {
    "ls": LS_BODY,
    "idb": IDB_BODY,
    "cache": CACHE_BODY,
    "fs": FS_BODY,
}


def get_reproducible_string16(nonce: bytes, counter: int) -> str:
    """Derive the Nth synthetic hostname from a nonce.

    Origins are generated rather than recorded, so the set is stable across
    runs for a given nonce. Changing the nonce changes every hostname, which
    also invalidates the `test_url` hardcoded in the raptor manifests.
    """
    data = nonce + str(counter).encode("utf-8")
    hash_digest = hashlib.sha256(data).digest()
    hash_b32 = base64.b32encode(hash_digest).decode("ascii").lower()
    return hash_b32[:16]


def origin_for(nonce: bytes, counter: int, port: int = ORIGIN_PORT) -> str:
    from condprof.origin_server import origin

    return origin(f"test-{get_reproducible_string16(nonce, counter)}", port)


def _load_script():
    return Path(__file__).with_name("qm_init.js").read_text()


def _do_dirty_shutdown_desktop(session, logger, profile_dir):
    import psutil

    from condprof.helpers import detach_session

    processes = _firefox_processes(profile_dir)
    if not processes:
        raise Exception(
            "Dirty shutdown requested but no Firefox process using the profile "
            f"{profile_dir} was found; the profile would only reflect a clean "
            "shutdown"
        )
    detach_session(session)
    for process in processes:
        logger.info(f"Killing Firefox process {process.pid}")
        try:
            process.kill()
            process.wait(timeout=10)
        except psutil.NoSuchProcess:
            continue
        except psutil.TimeoutExpired:
            if process.status() == psutil.STATUS_ZOMBIE:
                logger.info("Firefox is zombie (reaped by geckodriver), proceeding")
            else:
                logger.warning("Firefox did not die within 10s after SIGKILL")
                raise


def _firefox_processes(profile_dir):
    """Firefox processes started with profile_dir on their command line,
    parents before their children.

    Walking down from geckodriver does not work everywhere: on Windows the
    launcher process exits once the browser runs, so the browser is no
    longer a child of geckodriver.
    """
    import psutil

    wanted = os.path.normcase(os.path.normpath(profile_dir))
    found = []
    for process in psutil.process_iter(["pid", "ppid", "name", "cmdline"]):
        info = process.info
        if "firefox" not in (info["name"] or "").lower():
            continue
        args = info["cmdline"] or []
        if any(wanted in os.path.normcase(os.path.normpath(arg)) for arg in args):
            found.append(process)
    pids = {process.pid for process in found}
    found.sort(key=lambda process: process.info["ppid"] in pids)
    return found


def _do_dirty_shutdown_android(session, logger, app_name):
    from mozdevice import ADBDeviceFactory

    from condprof.helpers import detach_session

    logger.info(f"Force-stopping Android app: {app_name}")
    detach_session(session)
    # ADBDeviceFactory hands back the device AndroidEnv already created.
    ADBDeviceFactory(logger_name="adb").stop_application(app_name)


def do_dirty_shutdown(session, logger, options):
    from condprof.helpers import is_mobile

    if is_mobile(options.get("platform", "")):
        app_name = options.get("app_name")
        _do_dirty_shutdown_android(session, logger, app_name)
    else:
        _do_dirty_shutdown_desktop(session, logger, options["profile_dir"])


def dirty_shutdown_mode(value):
    """The mode `dirty_shutdown` selects, or None for a clean shutdown."""
    if value is True:
        return "after_write"
    if not value:
        return None
    if value not in DIRTY_SHUTDOWN_MODES:
        raise ValueError(
            f"dirty_shutdown must be a boolean or one of {DIRTY_SHUTDOWN_MODES}, "
            f"not {value!r}"
        )
    return value


def flush_count(max_urls, fraction):
    """How many origins a step with `flush_fraction` flushes, or None."""
    if fraction is None:
        return None
    if not isinstance(fraction, (int, float)) or not 0 <= fraction <= 1:
        raise ValueError(f"flush_fraction must be a number in [0, 1], not {fraction!r}")
    return math.ceil(max_urls * fraction)


async def storage_initialization(session, options):
    from condprof.helpers import execute_async_script, is_mobile, quit_browser
    from condprof.util import logger

    max_urls = options.get("max_urls", 1000)
    nonce = options.get("nonce", "abcd1234efgh5678").encode("utf-8")
    storage_api = options.get("storage_api", "ls")
    idle_time_ms = options.get("idle_time_ms", 1000)
    dirty_shutdown = dirty_shutdown_mode(options.get("dirty_shutdown", False))
    kill_delay_ms = options.get("kill_delay_ms", DEFAULT_KILL_DELAY_MS)
    flushes = flush_count(max_urls, options.get("flush_fraction"))

    script_options = {
        "origins": [origin_for(nonce, i) for i in range(max_urls)],
        "storage_api": storage_api,
        "persisted": bool(options.get("persisted", False)),
        "mobile": is_mobile(options.get("platform", "")),
        "max_tabs": min(max_urls, options.get("max_tabs", 100)),
        "restore_on_demand": bool(options.get("restore_on_demand", True)),
        "flush_count": flushes,
    }
    logger.info(
        f"Writing {storage_api} storage for {max_urls} origins "
        f"(persisted={script_options['persisted']}, "
        f"tabs={0 if script_options['mobile'] else script_options['max_tabs']})"
    )
    result = await execute_async_script(
        session, _load_script(), json.dumps(script_options)
    )
    if not isinstance(result, dict) or result.get("result", 0) != 0:
        raise Exception(f"Populating the profile failed: {result}")

    logger.info(f"Populated {result.get('origins')} origins, {result.get('tabs')} tabs")
    if flushes is not None:
        logger.info(f"Flushed the metadata of {result.get('flushed')} origins")

    if idle_time_ms is not None:
        logger.info(f"Idling for {idle_time_ms} ms")
        await asyncio.sleep(idle_time_ms * 0.001)

    if dirty_shutdown == "during_shutdown":
        logger.info(f"Quitting; killing the browser in {kill_delay_ms} ms")
        await quit_browser(session)
        await asyncio.sleep(kill_delay_ms * 0.001)

    if dirty_shutdown:
        do_dirty_shutdown(session, logger, options)

    return {}
