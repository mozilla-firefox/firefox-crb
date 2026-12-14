# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import functools
import gc
import multiprocessing
import os
import pickle
import tempfile
import unittest
from io import BytesIO
from unittest import mock

import mozpack.path as mozpath
from mozunit import main

from mozbuild.frontend import reader as reader_module
from mozbuild.frontend.context import VARIABLES, Context
from mozbuild.frontend.reader import (
    BuildReader,
    BuildReaderError,
    _ContextPickler,
    _ContextUnpickler,
)
from mozbuild.frontend.sandbox import CodeCache
from mozbuild.test.common import MockConfig

data_path = mozpath.join(mozpath.abspath(mozpath.dirname(__file__)), "data")

START_METHODS = [
    m
    for m in ("spawn", "fork", "forkserver")
    if m in multiprocessing.get_all_start_methods()
]


def describe(value, seen=None):
    """Returns a structure of builtin types describing a value read from
    moz.build files, with the types of all the objects in it, so that two
    readings of the same files compare equal."""
    if seen is None:
        seen = set()
    if isinstance(value, Context):
        ref = (type(value), value.main_path, value.objdir)
        if id(value) in seen:
            return ref
        seen.add(id(value))
        return (
            ref,
            value.all_paths,
            {k: describe(v, seen) for k, v in sorted(dict.items(value))},
        )
    if isinstance(value, (str, int, float, type(None))):
        attrs = getattr(value, "__dict__", {})
        return (
            type(value),
            value,
            {k: describe(v, seen) for k, v in sorted(attrs.items())},
        )
    if isinstance(value, dict):
        return (
            type(value),
            {k: describe(v, seen) for k, v in value.items()},
            describe(getattr(value, "__dict__", None), seen),
        )
    if isinstance(value, (set, frozenset)):
        return (type(value), sorted(repr(describe(v, seen)) for v in value))
    if isinstance(value, (list, tuple)):
        return (
            type(value),
            [describe(v, seen) for v in value],
            describe(getattr(value, "__dict__", None), seen),
        )
    if isinstance(value, functools.partial):
        return (type(value), value.func, describe(value.args, seen))
    if callable(value):
        return (type(value), getattr(value, "__qualname__", None))
    attrs = {}
    for cls in type(value).__mro__:
        for name in cls.__dict__.get("__slots__", ()):
            if hasattr(value, name) and name != "__weakref__":
                attrs[name] = getattr(value, name)
    attrs.update(getattr(value, "__dict__", {}))
    return (type(value), {k: describe(v, seen) for k, v in sorted(attrs.items())})


class TestParallelBuildReader(unittest.TestCase):
    def setUp(self):
        self._old_env = dict(os.environ)
        os.environ.pop("MOZ_OBJDIR", None)

    def tearDown(self):
        os.environ.clear()
        os.environ.update(self._old_env)

    def reader(self, name, code_cache=None):
        return BuildReader(
            MockConfig(
                mozpath.join(data_path, name), extra_substs={"ENABLE_TESTS": "1"}
            ),
            code_cache=code_cache,
        )

    def start_method(self, method):
        """Makes the reader use the given multiprocessing start method."""
        return mock.patch.object(
            reader_module,
            "_worker_context",
            return_value=multiprocessing.get_context(method),
        )

    def read_parallel(self, reader, method):
        # Machines with one CPU read serially.
        reader._max_workers = max(reader._max_workers, 2)
        with self.start_method(method):
            return list(reader.read_topsrcdir(parallel=True))

    def test_same_contexts(self):
        serial_reader = self.reader("reader-parallel")
        serial = list(serial_reader.read_topsrcdir())
        # Make sure that the test covers subtrees read by workers.
        self.assertTrue(
            any(
                len(mozpath.split(mozpath.relpath(c.main_path, c.config.topsrcdir)))
                > BuildReader.PARALLEL_READ_DEPTH + 1
                for c in serial
            )
        )
        for method in START_METHODS:
            with self.subTest(method=method):
                reader = self.reader("reader-parallel")
                contexts = self.read_parallel(reader, method)
                self.assertEqual(describe(contexts), describe(serial))
                self.assertEqual(
                    reader._read_files.keys(), serial_reader._read_files.keys()
                )
                self.assertEqual(reader._file_count, serial_reader._file_count)
                for context in contexts:
                    self.assertIs(context.config, reader.config)
                    if type(context) is Context:
                        self.assertIs(context._finder, reader.finder)
                        self.assertIs(context._allowed_variables, VARIABLES)

    def test_split_subtrees(self):
        """Workers leave the directories they don't have time to read to
        other workers, in groups."""
        serial_reader = self.reader("reader-parallel")
        serial = list(serial_reader.read_topsrcdir())
        for method in START_METHODS:
            with self.subTest(method=method):
                reader = self.reader("reader-parallel")
                reader.PARALLEL_READ_SPLIT_TIME = 0
                reader.PARALLEL_READ_SPLIT_COUNT = 2
                with mock.patch.object(
                    BuildReader,
                    "_receive_subtree",
                    side_effect=BuildReader._receive_subtree,
                    autospec=True,
                ) as receive_subtree:
                    contexts = self.read_parallel(reader, method)
                self.assertEqual(describe(contexts), describe(serial))
                self.assertEqual(
                    reader._read_files.keys(), serial_reader._read_files.keys()
                )
                self.assertEqual(reader._file_count, serial_reader._file_count)
                # a/a1, a/a2, b/b1 and c/c1, then the a1 worker reads deep and
                # deeper and leaves deep/deeper2, [d2] and [d3, d4], and the
                # worker reading d3 leaves d4.
                self.assertEqual(receive_subtree.call_count, 8)

    def test_code_cache(self):
        serial = list(self.reader("reader-parallel").read_topsrcdir())
        all_paths = sorted({p for c in serial for p in c.all_paths})
        for method in START_METHODS:
            with self.subTest(method=method), tempfile.TemporaryDirectory() as tmp:
                path = os.path.join(tmp, "code.marshal")
                code_cache = CodeCache(path)
                reader = self.reader("reader-parallel", code_cache=code_cache)
                reader.PARALLEL_READ_SPLIT_TIME = 0
                self.read_parallel(reader, method)
                code_cache.save()
                self.assertEqual(
                    sorted(p for p, _ in CodeCache(path)._cached), all_paths
                )

    def test_spawn_init_file(self):
        named_temporary_file = tempfile.NamedTemporaryFile
        for method in START_METHODS:
            with self.subTest(method=method):
                paths = []

                def record(*args, **kwargs):
                    fh = named_temporary_file(*args, **kwargs)
                    paths.append(fh.name)
                    return fh

                reader = self.reader("reader-parallel")
                with mock.patch.object(tempfile, "NamedTemporaryFile", record):
                    self.read_parallel(reader, method)
                self.assertEqual(len(paths), 1 if method == "spawn" else 0)
                if reader._pool_shutdown:
                    reader._pool_shutdown.join()
                del reader
                gc.collect()
                for path in paths:
                    self.assertFalse(os.path.exists(path))

    def test_spawn_init_file_unpicklable(self):
        reader = self.reader("reader-parallel")
        reader._max_workers = max(reader._max_workers, 2)
        with self.start_method("spawn"), mock.patch.object(
            tempfile, "NamedTemporaryFile"
        ) as named_temporary_file:
            with self.assertRaises((pickle.PicklingError, AttributeError)):
                list(reader.read_topsrcdir(parallel=True, process=lambda context: None))
        named_temporary_file.assert_not_called()

    def test_spawn_init_file_write_error(self):
        named_temporary_file = tempfile.NamedTemporaryFile
        paths = []

        def failing_write(*args, **kwargs):
            fh = named_temporary_file(*args, **kwargs)
            paths.append(fh.name)
            fh.write = mock.Mock(side_effect=OSError("No space left on device"))
            return fh

        reader = self.reader("reader-parallel")
        reader._max_workers = max(reader._max_workers, 2)
        with self.start_method("spawn"), mock.patch.object(
            tempfile, "NamedTemporaryFile", failing_write
        ):
            with self.assertRaisesRegex(OSError, "No space left on device"):
                list(reader.read_topsrcdir(parallel=True))
        self.assertEqual(len(paths), 1)
        self.assertFalse(os.path.exists(paths[0]))

    def test_context_pickler_shared(self):
        shared = [[i] for i in range(300)]
        shared.insert(5, shared[0])
        new = ["new"]
        obj = [shared[0], shared[150], shared[300], new, new]
        data = BytesIO()
        pickler = _ContextPickler(data, shared)
        pickler.dump(obj)
        pickler.dump(obj)
        data.seek(0)
        for _ in range(2):
            result = _ContextUnpickler(data, shared).load()
            self.assertIs(result[0], shared[0])
            self.assertIs(result[1], shared[150])
            self.assertIs(result[2], shared[300])
            self.assertEqual(result[3], new)
            self.assertIsNot(result[3], new)
            self.assertIs(result[4], result[3])

    def test_worker_context(self):
        for methods, method, expected in (
            (["fork", "spawn", "forkserver"], None, "fork"),
            (["forkserver", "fork", "spawn"], None, "forkserver"),
            (["spawn", "fork", "forkserver"], None, "forkserver"),
            (["spawn", "fork", "forkserver"], "fork", "fork"),
            (["spawn", "fork", "forkserver"], "spawn", "forkserver"),
            (["spawn"], None, "spawn"),
        ):
            with self.subTest(methods=methods, method=method):
                with mock.patch.object(
                    multiprocessing, "get_all_start_methods", return_value=methods
                ), mock.patch.object(
                    multiprocessing, "get_start_method", return_value=method
                ), mock.patch.object(
                    multiprocessing,
                    "get_context",
                    side_effect=lambda method: mock.Mock(name=method),
                ):
                    context = reader_module._worker_context()
                self.assertEqual(context._mock_name, expected)
                self.assertEqual(
                    context.set_forkserver_preload.called, expected == "forkserver"
                )
                if expected == "forkserver":
                    self.assertIn(
                        "__main__", context.set_forkserver_preload.call_args.args[0]
                    )

    def test_gyp(self):
        def reader():
            return BuildReader(
                MockConfig(
                    mozpath.join(data_path, "reader-parallel-gyp"),
                    extra_substs={"CC_TYPE": "clang", "OS_TARGET": "Linux"},
                )
            )

        serial = list(reader().read_topsrcdir())
        self.assertEqual(
            [c.relobjdir for c in serial],
            [
                "",
                "a",
                "a/b",
                "a/top/test_b",
                "a/top/test_d",
                "a/b/out/test_b",
                "a/b/out/test_d",
            ],
        )
        for method in START_METHODS:
            with self.subTest(method=method):
                calls = []

                def create_gyp_processors(self, context):
                    processors = create(self, context)
                    calls.extend(("gyp", context.relobjdir) for _ in processors)
                    return processors

                def submit_subtree(self, pool, read):
                    calls.append(("subtree",))
                    return submit(self, pool, read)

                create = BuildReader._create_gyp_processors
                submit = BuildReader._submit_subtree
                with mock.patch.object(
                    BuildReader, "_create_gyp_processors", create_gyp_processors
                ), mock.patch.object(BuildReader, "_submit_subtree", submit_subtree):
                    contexts = self.read_parallel(reader(), method)
                self.assertEqual(describe(contexts), describe(serial))
                self.assertEqual(calls[0], ("gyp", "a"))

    def test_gyp_error_after_subtree_error(self):
        """A GYP processor created before the subtrees are read fails at the
        turn of its context, after the error in the subtree before it."""
        create = BuildReader._create_gyp_processors

        def create_gyp_processors(self, context):
            if context.relsrcdir == "c":
                raise RuntimeError("GYP processor of c")
            return create(self, context)

        with mock.patch.object(
            BuildReader, "_create_gyp_processors", create_gyp_processors
        ):
            for method in START_METHODS:
                with self.subTest(method=method):
                    e = self.assertSameError("reader-parallel-gyp-error", method, 0.05)
                    self.assertEqual(
                        e.actual_file,
                        mozpath.join(
                            data_path, "reader-parallel-gyp-error", "a/b/moz.build"
                        ),
                    )

    def test_gyp_error(self):
        create = BuildReader._create_gyp_processors

        def create_gyp_processors(self, context):
            if context.relsrcdir == "a":
                raise RuntimeError("GYP processor of a")
            return create(self, context)

        def reader():
            return BuildReader(
                MockConfig(
                    mozpath.join(data_path, "reader-parallel-gyp"),
                    extra_substs={"CC_TYPE": "clang", "OS_TARGET": "Linux"},
                )
            )

        with mock.patch.object(
            BuildReader, "_create_gyp_processors", create_gyp_processors
        ):
            with self.assertRaises(BuildReaderError) as serial:
                list(reader().read_topsrcdir())
            self.assertIn("GYP processor of a", str(serial.exception))
            for method in START_METHODS:
                with self.subTest(method=method):
                    with self.assertRaises(BuildReaderError) as parallel:
                        self.read_parallel(reader(), method)
                    self.assertEqual(str(parallel.exception), str(serial.exception))

    def assertSameError(self, name, method, split_time):
        with self.assertRaises(BuildReaderError) as serial:
            list(self.reader(name).read_topsrcdir())
        reader = self.reader(name)
        reader.PARALLEL_READ_SPLIT_TIME = split_time
        with self.assertRaises(BuildReaderError) as parallel:
            self.read_parallel(reader, method)
        self.assertEqual(str(parallel.exception), str(serial.exception))
        return parallel.exception

    def test_error_in_subtree(self):
        for method in START_METHODS:
            for split_time in (BuildReader.PARALLEL_READ_SPLIT_TIME, 0):
                with self.subTest(method=method, split_time=split_time):
                    e = self.assertSameError(
                        "reader-parallel-error", method, split_time
                    )
                    self.assertEqual(
                        e.actual_file,
                        mozpath.join(
                            data_path, "reader-parallel-error", "a/a1/moz.build"
                        ),
                    )

    def test_error_in_split_subtree(self):
        """With a split time of 0, the worker reading a/a1 leaves a/a1/d3,
        where the error is, to another worker."""
        for method in START_METHODS:
            with self.subTest(method=method):
                e = self.assertSameError("reader-parallel-split-error", method, 0)
                self.assertEqual(
                    e.actual_file,
                    mozpath.join(
                        data_path, "reader-parallel-split-error", "a/a1/d3/moz.build"
                    ),
                )

    def test_repeated_dir_in_subtrees(self):
        for method in START_METHODS:
            for split_time in (BuildReader.PARALLEL_READ_SPLIT_TIME, 0):
                with self.subTest(method=method, split_time=split_time):
                    e = self.assertSameError(
                        "reader-parallel-repeated-dir", method, split_time
                    )
                    self.assertIn(
                        "A directory should not be added to DIRS twice", str(e)
                    )

    def test_error_before_outside_path(self):
        """The error in a/a1 comes before the directory outside of the source
        directory that is listed after a."""
        for method in START_METHODS:
            for split_time in (BuildReader.PARALLEL_READ_SPLIT_TIME, 0):
                with self.subTest(method=method, split_time=split_time):
                    e = self.assertSameError(
                        "reader-parallel-outside-error", method, split_time
                    )
                    self.assertEqual(
                        e.actual_file,
                        mozpath.join(
                            data_path, "reader-parallel-outside-error", "a/a1/moz.build"
                        ),
                    )

    def test_outside_path_in_split_subtree(self):
        """With a split time of 0, the worker reading a/a1 leaves the
        directory outside of the source directory to another worker."""
        for method in START_METHODS:
            with self.subTest(method=method):
                e = self.assertSameError("reader-parallel-split-outside", method, 0)
                self.assertIn(
                    "Attempting to process file outside of allowed paths", str(e)
                )

    @unittest.skipUnless("fork" in START_METHODS, "Mocks need to be in the workers")
    def test_worker_exception(self):
        """Exceptions in workers that aren't errors in moz.build files
        propagate as they are."""
        reader = self.reader("reader-parallel")
        with mock.patch.object(
            BuildReader,
            "_read_subtree",
            side_effect=RuntimeError("Unexpected error in a worker"),
        ):
            with self.assertRaisesRegex(RuntimeError, "Unexpected error in a worker"):
                self.read_parallel(reader, "fork")

    @unittest.skipUnless("fork" in START_METHODS, "Mocks need to be in the workers")
    def test_error_only_in_worker(self):
        reader = self.reader("reader-parallel")
        with mock.patch.object(
            BuildReader, "_read_subtree", return_value="Error in a worker"
        ):
            with self.assertRaisesRegex(
                Exception,
                "Reading moz.build files in parallel failed, but not serially",
            ) as e:
                self.read_parallel(reader, "fork")
        self.assertEqual(str(e.exception.__cause__), "Error in a worker")


if __name__ == "__main__":
    main()
