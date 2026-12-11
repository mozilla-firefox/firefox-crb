# mozharness

## Performance test scripts
This section applies to the performance scripts: `mozharness/mozilla/testing/raptor.py`, `raptor_ab.py`, `talos.py`, and `scripts/raptor_script.py`, `raptor_ab_script.py`, `talos_script.py`, `awsy_script.py`. They are owned by the perftest team.

- Put test logic in the harness (`testing/raptor`, `testing/talos`, `python/mozperftest`), not here. These scripts only set up the environment and call the harness.
- A new harness option needs a matching entry in the script's `config_options` and must be passed through to the harness command; check that local `mach` runs and CI runs get the same value.
- Log with the mozharness log methods (`self.info`, `self.warning`, `self.critical`), not `print`.
- Use `pathlib` and f-strings in new code, even where the surrounding code uses `os.path` and `%`-formatting.
- Do not change existing behaviour that your patch does not need to change; no drive-by refactors.
- Check your change with `./mach python-test testing/mozharness` and a try push of one affected suite.
