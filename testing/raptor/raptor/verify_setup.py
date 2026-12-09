# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Import every raptor module and the harness packages raptor installs, so
that a module only imported at test time cannot break silently. Run it with
the virtualenv's Python; it exits with 1 if an import fails.
"""

import importlib
import pkgutil
import platform
import sys
import traceback
from pathlib import Path

RAPTOR_DIR = Path(__file__).resolve().parent

# Packages that raptor installs into its virtualenv from the tests archive
# (see testing/raptor/requirements.txt), checked with all of their modules.
HARNESS_PACKAGES = ("condprof", "mozperfcommon")

# Modules that are only meant to be run on, or imported by, other tools.
SKIPPED_MODULES = {
    "verify_setup",
    # The profile creation entry point pip-installs its requirements when it
    # is imported (condprof.check_install). Raptor does not import it.
    "condprof.main",
    "condprof.tests",
}


def raptor_modules():
    """Yield the names of the raptor modules, as raptor itself imports them."""
    for module in pkgutil.iter_modules([str(RAPTOR_DIR)]):
        if module.ispkg:
            package = module.name
            yield package
            for sub in pkgutil.iter_modules([str(RAPTOR_DIR / package)]):
                yield f"{package}.{sub.name}"
        else:
            yield module.name


def package_modules(package_name):
    """Yield the names of a package and all of its modules."""
    package = importlib.import_module(package_name)
    yield package_name
    for module in pkgutil.walk_packages(package.__path__, prefix=f"{package_name}."):
        yield module.name


def is_skipped(name):
    return any(name == s or name.startswith(f"{s}.") for s in SKIPPED_MODULES)


def try_import(name, failures):
    """Returns False if the module is skipped, True if an import was tried."""
    if is_skipped(name):
        return False
    try:
        importlib.import_module(name)
    except (Exception, SystemExit):  # exiting on import is a failure too
        failures.append((name, traceback.format_exc()))
    return True


def main():
    print(f"Python {platform.python_version()} at {sys.executable}")
    print(f"Platform: {platform.platform()}")

    # Same import paths as a real run: raptor.py imports its modules by name
    # from its own directory, and mozharness puts the parent directory (for
    # the logger, browsertime and constants packages) on PYTHONPATH.
    sys.path[:0] = [str(RAPTOR_DIR), str(RAPTOR_DIR.parent)]

    failures = []
    checked = 0

    for name in raptor_modules():
        checked += try_import(name, failures)

    for package_name in HARNESS_PACKAGES:
        try:
            names = list(package_modules(package_name))
        except (Exception, SystemExit):
            failures.append((package_name, traceback.format_exc()))
            checked += 1
            continue
        for name in names:
            checked += try_import(name, failures)

    for name, error in failures:
        print(f"TEST-UNEXPECTED-FAIL | verify_setup | cannot import {name}")
        print(error)

    if failures:
        print(
            f"verify_setup: {len(failures)} of {checked} modules failed to import",
            file=sys.stderr,
        )
        return 1

    print(f"verify_setup: all {checked} modules imported")
    return 0


if __name__ == "__main__":
    sys.exit(main())
