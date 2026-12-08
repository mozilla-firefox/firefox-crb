# Gecko AI Runtime

 - `toolkit/components/ml` uses TypeScript with JSDoc. Always run `./mach ts check toolkit/components/ml` and ensure your changes are clean as this check doesn't typically run in CI.
 - The bar to write a comment is very high. Document non-obvious gotchas, but mostly defer comment writing to humans. Don't be surprised a comment is deleted as useless. Avoid m-dashes, parentheticals, semi-colons, and -- when writing. Prefer simple phrasing, and avoid implementation details.

## Tests

Tests should be as fully e2e as possible, but written to be fast. Mock the outermost boundaries of the application, for instance creating real HTTP servers and running real toy models, rather than mocking out APIs within the engine. A test should serve as proof that code actually works.

Good examples:
- `MLTestUtils.sys.mjs` has `createMockModelHub` which is used in `browser_ml_model_hub_engine_e2e.js`. See how `test_hwinference_loads_model_served_by_hub`
is able to fully run e2e using real model downloads.
- `browser_ml_textgeneration_*.js` has a nice separation of concerns by test.
- `browser_ml_textgeneration_concurrency.js` proves that concurrency works in a convincing test.
- `browser_ml_model_hub_*.js` are examples of tests that were backfilled with full characterizations first. See the git blame if needed.

Bad:
- toolkit/components/ml/tests/browser/*.worker.mjs these worker files tend to be created too frequently, and are brittle.
- toolkit/components/ml/tests/tools/*.py this hub is hard to use
- Avoid perf tests that exercise the engine outside of a feature of where it is used. It's better to be in `browser` rather than `toolkit`.

## Test Organization

The most salient regression tests are the browser tests:
- ./tests/browser
Performance tests are generally outdated:
- ./docs/perf.md
- ./tests/browser_perf
- Prefer performance tests with the feature using MLPerfTestUtils.init(this)
Models with real downloads:
- ./tests/browser_models/*.js
C++ Tests for HWInference and llama.cpp:
- ./tests/gtest
Use very very sparingly:
- ./tests/xpcshell
Generally skip the WIP evals. Run through `./mach eval`:
- ./tests/browser_eval
