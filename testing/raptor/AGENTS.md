# Raptor

Raptor runs page load, benchmark and scenario tests through Browsertime. Much of this directory predates the current conventions; copy the files listed below, not whatever is nearest.

## Files to copy from

- New benchmark: manifest `raptor/tests/benchmarks/jetstream3-desktop.toml`, test script `browsertime/jetstream3.js`, support class `browsertime/support-scripts/jetstream3.py` (subclass of `BasePythonSupport` in `raptor/base_python_support.py`).
- Unit tests: `test/test_filters.py`: plain `pytest` functions, `pytest.mark.parametrize` for input tables, `mozunit.main()` at the end. Keep its `sys.path` setup; Raptor modules are imported by bare name.

## Do not copy

- WebExtension-based code paths (`addon_utils.py`, `webext` branches in `perftest.py`, `manifest.py`, `output.py`). They are deprecated; new tests use Browsertime.
- `os.path`, `%`-formatting, `.format()` and the `collections` module, even where the surrounding code uses them.
- Early `return` to skip a test; use `pytest.mark.skipif`.

## Rules

- Use `pathlib`, f-strings, and plain `dict`/`list` (`setdefault`, `del lst[:-N]`).
- Do not add a Chrome (or other non-Firefox browser) job that runs regularly without the matching Firefox job on the same platform.
- Do not change existing behaviour that your patch does not need to change; no drive-by refactors.
- Test names describe what they check. Do not add comments or docstrings to tests.
- After changing a test manifest or harness option, run `./mach perfdocs --generate` and include the result.

## Checking your change

- `./mach python-test --subsuite raptor`
- `./mach lint -l ruff testing/raptor`
- Run the affected test locally with `./mach raptor -t <test>` using its default cycle counts. On Android, always pass `--no-install`.
