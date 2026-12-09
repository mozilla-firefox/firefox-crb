# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
import pathlib

from mozperftest.perfdocs.logger import PerfDocLogger
from mozperftest.perfdocs.utils import read_yaml

logger = PerfDocLogger()

HARDWARE_YAML = pathlib.Path(__file__).parent / "hardware.yml"

ANCHOR_PREFIX = "hardware-"


class HardwareDocs:
    """
    This is a singleton so that the platforms found by every framework
    gatherer end up in the same place, and so that the warnings for the pools
    that are missing a mapping are only issued once. The setup is done in
    `__new__` rather than in an `__init__`, which would run again, and reset
    the gathered platforms, on every instantiation.
    """

    _instance = None

    def __new__(cls, yaml_path=HARDWARE_YAML):
        if cls._instance is None:
            cls._instance = super().__new__(cls)
            cls._instance._setup(yaml_path)
        return cls._instance

    def _setup(self, yaml_path):
        self._yaml_path = yaml_path
        self._hardware = (read_yaml(yaml_path) or {}).get("hardware", {})
        self._warned = set()

        self._pools = {}
        for key, hardware in self._hardware.items():
            for pool in hardware.get("worker-pools") or []:
                self._pools[pool] = key

        self._platforms = {}

    def _warn(self, msg):
        if msg in self._warned:
            return
        self._warned.add(msg)
        logger.warning(msg, self._yaml_path, restricted=False)

    def record_platform(self, platform, worker_pool):
        if self.get_hardware_key(worker_pool, platform=platform) is None:
            return
        self._platforms.setdefault(worker_pool, set()).add(platform)

    def get_hardware_key(self, worker_pool, platform=None):
        """
        A warning is issued for the pools that have no mapping so that
        `./mach perfdocs` fails until one is added.
        """
        key = self._pools.get(worker_pool)
        if key is None:
            self._warn(
                f"Missing a hardware mapping for the worker pool `{worker_pool}`"
                + (f" (used by `{platform}`)" if platform else "")
                + f". Add it to {self._yaml_path.name}."
            )
        return key

    def get_platform_link(self, platform, worker_pools):
        """
        A platform can run on more than one pool, e.g. the A55 tests are split
        across two device farms, but those pools are all made of the same
        hardware so a single reference is produced.
        """
        keys = sorted({
            key
            for key in (
                self.get_hardware_key(worker_pool, platform=platform)
                for worker_pool in worker_pools
            )
            if key is not None
        })

        if not keys:
            return platform
        return f"{{ref}}`{platform} <{ANCHOR_PREFIX}{keys[0]}>`"

    def build_hardware_documentation(self):
        groups = {}
        for key, hardware in self._hardware.items():
            groups.setdefault(hardware.get("group", "Other"), []).append((
                key,
                hardware,
            ))

        documentation = []
        for group, entries in groups.items():
            documentation.extend([f"### {group}", ""])

            for key, hardware in entries:
                name = hardware["name"]
                if hardware.get("reference"):
                    name = f"[{name}]({hardware['reference']})"

                documentation.extend([
                    f"({ANCHOR_PREFIX}{key})=",
                    "",
                    f"#### {name}",
                    "",
                ])

                if hardware.get("description"):
                    documentation.extend([hardware["description"], ""])

                for field in ("location", "machines", "notes"):
                    if hardware.get(field):
                        documentation.append(
                            f"* **{field.capitalize()}**: {hardware[field]}"
                        )

                documentation.append("* **Worker pools, and their platforms**:")
                for pool in hardware.get("worker-pools") or []:
                    documentation.append(f"  * `{pool}`")
                    for platform in sorted(self._platforms.get(pool, [])):
                        documentation.append(f"    * `{platform}`")

                documentation.extend(["", "```text"])
                for field, value in hardware.get("specifications", {}).items():
                    documentation.append(f"{field}: {value}")
                documentation.extend(["```", ""])

        return documentation
