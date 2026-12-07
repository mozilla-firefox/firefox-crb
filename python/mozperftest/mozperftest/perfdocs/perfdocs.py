# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
import os
import pathlib


def run_perfdocs(config, logger=None, paths=None, generate=True, regen_variants=False):
    """
    :param dict config: Unused, always None.
    :param list paths: The paths that are being tested. Used to filter
        out errors from files outside of these paths.
    """
    from mozperftest.perfdocs.logger import PerfDocLogger

    if not os.environ.get("WORKSPACE", None):
        top_dir = pathlib.Path(__file__).absolute().parents[4].resolve()
    else:
        top_dir = pathlib.Path(os.environ.get("WORKSPACE")).resolve()

    PerfDocLogger.LOGGER = logger
    PerfDocLogger.TOP_DIR = top_dir

    target_dir = [p for p in map(pathlib.Path, paths) if p.exists()]
    rel_paths = []
    for path in target_dir:
        try:
            rel_paths.append(path.relative_to(top_dir))
        except ValueError:
            rel_paths.append(path)

    PerfDocLogger.PATHS = rel_paths

    import datetime as _real_datetime
    import types

    # Import the variant transform module so we can patch its datetime
    # reference before generating tasks. Without this, variants whose
    # expiration date has passed would be dropped from the task
    # graph, causing infra-like failures.
    import gecko_taskgraph.transforms.test.variant as _variant_module
    from tryselect.tasks import generate_tasks

    _orig_datetime = _variant_module.datetime
    try:
        if not regen_variants:

            class _OldDateTime(_real_datetime.datetime):
                @classmethod
                def today(cls):
                    return _real_datetime.datetime(2000, 1, 1)

            _variant_module.datetime = types.SimpleNamespace(datetime=_OldDateTime)

        task_graph = generate_tasks(full=True, disable_target_task_filter=True).tasks
    finally:
        _variant_module.datetime = _orig_datetime

    # Late import because logger isn't defined until later
    from mozperftest.perfdocs.generator import Generator
    from mozperftest.perfdocs.verifier import Verifier

    verifier = Verifier(top_dir, task_graph)
    verifier.validate_tree()

    if not PerfDocLogger.FAILED:
        generator = Generator(verifier, generate=generate, workspace=top_dir)
        generator.generate_perfdocs()

    return PerfDocLogger.FAILED
