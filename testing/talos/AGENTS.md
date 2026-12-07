# Talos

Talos is the older desktop-only harness. It is maintained, but most of its code predates the current conventions; copy the files listed below, not whatever is nearest.

## New tests

- Prefer Raptor-Browsertime (`testing/raptor`) or mozperftest (`python/mozperftest`) for new tests. Ask the perftest team before adding a Talos test.
- Talos tests are classes in `talos/test.py` and suites in `talos.json`. Changing a test's pages, cycles or delays changes its baseline; say so in the commit message.

## Files to copy from

- Unit tests: `talos/unittests/test_allowlist.py`: `pytest` fixtures with `tmp_path`, `pathlib`, `mozunit.main()` at the end.

## Do not copy

- `os.path`, `%`-formatting, `.format()` and the `collections` module, even where the surrounding code uses them.

## Rules

- Use `pathlib`, f-strings, and plain `dict`/`list` (`setdefault`, `del lst[:-N]`).
- Do not change existing behaviour that your patch does not need to change; no drive-by refactors.
- Test names describe what they check. Do not add comments or docstrings to tests.
- After changing a test definition or harness option, run `./mach perfdocs --generate` and include the result.

## Checking your change

- `./mach python-test --subsuite talos`
- `./mach lint -l ruff testing/talos`
- Run the affected test locally with `./mach talos-test -a <test>` using its default cycle counts.
