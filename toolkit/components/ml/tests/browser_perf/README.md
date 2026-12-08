# ML Perf Tests

These are `mozperftest` browser-chrome tests. They are not run by `./mach mochitest`,
only by `./mach perftest`:

```sh
./mach perftest toolkit/components/ml/tests/browser_perf/browser_ml_engine_perf.js
```

See `toolkit/components/ml/docs/perf.md` for how to write a new one.
