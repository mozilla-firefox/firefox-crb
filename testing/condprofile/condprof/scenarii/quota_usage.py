# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Condprofile scenario that populates storage for quota usage testing.

Writes data of a configurable size into the requested storage types for the
test origin from a chrome script, then idles to let QuotaManager flush
metadata. The raptor test navigates to that origin, served from
ORIGIN_ROUTES, and reads navigator.storage.estimate().
"""

import asyncio
import json
from pathlib import Path

DEFAULT_CUSTOMIZATION = "qm_use"
ORIGIN_PORT = 8772
ORIGIN_HOST = "test-quota-usage"

CHECK_BODY = b"""
<!doctype html>
<html>
<head><meta charset="utf-8"><title>Quota Usage - Check</title></head>
<body>
<script>
document.title = 'READY';
</script>
</body>
</html>
"""

ORIGIN_ROUTES = {"check": CHECK_BODY}

STORAGE_TYPES = ("ls", "idb-v", "idb-eb", "cache", "fs")


def _load_script():
    return Path(__file__).with_name("qm_use.js").read_text()


async def quota_usage(session, options):
    from condprof.helpers import execute_async_script
    from condprof.origin_server import origin
    from condprof.util import logger

    storage_types = options.get("storage_types", list(STORAGE_TYPES))
    if unknown := set(storage_types) - set(STORAGE_TYPES):
        raise ValueError(
            f"Unknown storage_types {sorted(unknown)}; expected some of {STORAGE_TYPES}"
        )
    idle_time_ms = options.get("idle_time_ms", 2000)
    data_size_bytes = options.get("data_size_bytes", 1)

    script_options = {
        "origin": origin(ORIGIN_HOST, ORIGIN_PORT),
        "storage_types": storage_types,
        "data_size_bytes": data_size_bytes,
    }
    logger.info(f"Writing storage for {script_options}")
    result = await execute_async_script(
        session, _load_script(), json.dumps(script_options)
    )
    if not isinstance(result, dict) or result.get("result", 0) != 0:
        raise Exception(f"Storage data creation failed: {result}")

    logger.info(f"Data creation complete, idling for {idle_time_ms} ms")
    await asyncio.sleep(idle_time_ms * 0.001)

    return {}
