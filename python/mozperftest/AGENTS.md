# mozperftest

mozperftest runs a test as a chain of layers (system, test, metrics). Copy the files listed below, not whatever is nearest.

## Files to copy from

- New layer: `mozperftest/system/versionproducer.py`. Subclass `Layer` from `mozperftest/layers.py`, set `name`, `activated` and `arguments`, and return `metadata` from `run()`.
- Unit tests: `mozperftest/tests/test_versionproducer.py`. Build the environment with `get_running_env()` from `mozperftest/tests/support.py` and patch at the module that uses the dependency.
- Writing a test: `perfdocs/writing.md`.

## Do not copy

- The alert layer (`mozperftest/test/alert.py`) as a base for new tests; it only reruns tests from a Perfherder alert.
- Early `return` to skip a test (for example in `tests/test_pingserver.py`); use `pytest.mark.skipif`.
- `os.path`, `%`-formatting, `.format()` and the `collections` module, even where the surrounding code uses them.

## Rules

- Use `pathlib`, f-strings, and plain `dict`/`list` (`setdefault`, `del lst[:-N]`).
- When reproducing an alert, keep the CI options (for example `--extra-profiler-run`); people who debug alerts need the profiles.
- Do not change existing behaviour that your patch does not need to change; no drive-by refactors.
- Test names describe what they check. Do not add comments or docstrings to tests.
- After changing a test or an option, run `./mach perfdocs --generate` and include the result.

## Checking your change

- `./mach perftest-test`
- `./mach lint -l ruff python/mozperftest`
