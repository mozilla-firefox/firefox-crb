# QuotaManager Performance Testing

## Quota Usage Assertion Tests

These tests assert the byte count that `navigator.storage.estimate()`
reports after populating specific storage types via a conditioned profile.

### Test strategy

**Defect isolation.** Each storage type has its own subtest so that a
regression in reported usage can be traced to the responsible component:

- `quota-usage-ls` -- localStorage
- `quota-usage-idb-v` -- IndexedDB inline (value) storage
- `quota-usage-idb-eb` -- IndexedDB external blob storage
- `quota-usage-cache` -- Cache API
- `quota-usage-fs` -- Origin Private File System (OPFS)

**Cross-component interference.** The combined `quota-usage-all` subtest
populates all five storage types in a single profile. A regression here
that does not appear in the per-type tests indicates interference between
components.

**Small vs. large data sizes.** Each subtest exists in two variants:

- **Small** (1 byte of user data) -- fits on a single database page.
  Measures QuotaManager bookkeeping overhead without paging or caching
  effects.
- **Large** (1 MB of user data) -- spans many database pages
  (approximately 1000 localStorage pages at 1024 bytes, 250 IndexedDB
  pages at 4096 bytes). Exercises caching and paging code paths that
  small data does not reach.

The large variants use the `-large` suffix (e.g. `quota-usage-ls-large`).

### Running quota-usage tests locally

The support class builds the conditioned profile with condprof the first
time a subtest runs and caches it in `~/.condprof-cache`, then serves the
test origin from a local HTTP server for the test itself. The profile is
populated from a chrome script, so building it needs no network, but it does
need
the geckodriver that was built together with the Firefox binary under
test: put its directory (`<objdir>/x86_64-unknown-linux-gnu/<variant>` for
local builds) first on `PATH`, or pass it with `--browsertime-geckodriver`.

Run a single subtest, headless:

    ./mach raptor --browsertime -t quota-usage-all --browsertime-arg headless=true

Run a large variant:

    ./mach raptor --browsertime -t quota-usage-all-large --browsertime-arg headless=true

The profile a subtest builds is controlled by its `customization` in the
manifest. The command line can override that through raptor's
`--browsertime-arg` passthrough: `condprof.customization` takes a
customization name or a JSON object whose keys are merged over the
manifest's (command-line keys win), and `condprof.scenario` picks another
condprof scenario. For example, to populate 1 MB instead of 1 byte:

    ./mach raptor --browsertime -t quota-usage-ls \
        --browsertime-arg 'condprof.customization={"data_size_bytes": 1048576}'

Each distinct customization is cached separately; delete the archive from
`~/.condprof-cache` to force a rebuild.

### Running quota-usage tests on CI

<<<<<<< HEAD
    mach try perf --full -q "browsertime-quota-usage"
||||||| parent of 478f350986c0 (fixup! Bug 2005791 - Add quota usage assertion raptor test. r=#perftest-reviewers,#dom-storage)
## Run the suites on CI

To run the storage initialization suite on the four tracked platforms:

    mach try perf --full -q "'browsertime-storage-initialization 'shippable"

| Variation | Query |
|---|---|
| One platform | `-q "test-linux2404-64-shippable/opt-browsertime-storage-initialization"` |
| Android only | `-q "'browsertime-storage-initialization-mobile 'shippable"` |
| Quota usage suite | `-q "'browsertime-quota-usage 'shippable"` |

Task names: `browsertime-storage-initialization`,
`browsertime-storage-initialization-mobile`, `browsertime-quota-usage`,
`browsertime-quota-usage-mobile`; tier 2 on autoland and mozilla-central.
Treeherder symbols `Btime(si)` and `Btime(qu)`. Each task builds its
conditioned profile. Perfherder alerts per `loadQuotaMs-*` subtest; the
quota usage suite alerts at `alert_threshold = 0.01` (CI runs the small
variants only).

## Run a test locally

To run one subtest headless:

    ./mach raptor --browsertime -t si-clean --browsertime-arg headless=true

The geckodriver built with the Firefox under test must be first on `PATH`
(`<objdir>/x86_64-unknown-linux-gnu/<variant>` on Linux) or given with
`--browsertime-geckodriver <path>`.

| Variation | Flags |
|---|---|
| Firefox Profiler profile | `--gecko-profile` |
| Override the customization | `--browsertime-arg 'condprof.customization={"max_urls": 50, "dirty_shutdown": true}'` |
| Another condprof scenario | `--browsertime-arg condprof.scenario=qm_use` |
| Quota usage, all types, 1 MB | `-t quota-usage-all-large` |
| Android (device over adb, Fenix installed) | `--app fenix --binary org.mozilla.fenix` |

A JSON override is merged over the manifest's customization (command-line
keys win); a bare name replaces it. Each customization is cached in
`~/.condprof-cache`; delete the archive to rebuild, for example after
changing the scenario.

## Storage initialization subtests

Every subtest reports `QuotaManager::LoadQuota()` wall-clock time on the
quota manager I/O thread, read from `loadQuotaDurationMs` on
`nsIQuotaManagerServiceInternal` after the test page has loaded. The profile
holds `max_urls` origins (`test-<hash>.localhost`, derived from a fixed
nonce) with one record each, written through the origin's principal; on
desktop it also has a history visit and a tab per origin, so the measured
startup restores a session (lazily by default). Fenix keeps tabs outside
the Gecko profile, so Android profiles hold storage only. The test fails
instead of reporting when the page's origin has no `conditioned` record
(only the scenario writes one) or the quota manager knows a different
number of origins than the customization asked for.

| Subtest | Profile state | `LoadQuota()` path |
|---|---|---|
| `si-clean` | one clean session | cache read, baseline |
| `si-crash` | only session killed, no build id in the cache; `checkBuildId=true` for this subtest | cache rejected, full `InitializeRepository` scan |
| `si-dirty` | clean session, then every origin touched and killed before becoming quiescent | every row dirty, `RestoreAndInitializeOrigin` for each |
| `si-partial` | only session killed after an explicit flush of half the origins (`flush_fraction: 0.5`) | half the rows clean, `RestoreAndInitializeOrigin` for the dirty half |
| `si-nocache` | `storage.sqlite` deleted after the build | full scan, cache repopulated |
| `si-crShut` | writes done, quit requested, killed while `pauseOnIOThreadMs` holds shutdown before `UnloadQuota()` (`dirty_shutdown: "during_shutdown"`) | startup after a crash in shutdown |
| `si-dirtyIdb` | `si-dirty` with IndexedDB | recovery reads IndexedDB client directories |

Rows in `storage.sqlite` are written by the flush timer once an origin has
been write-quiescent for `dom.quotaManager.originWriteQuiescentThresholdMs`
and by `UnloadQuota()` at clean shutdown, which also records the build id.

### Cold and warm

Desktop runs `browser_cycles = 2`: the first cycle measures the state the
scenario built (`loadQuotaMs-cold`), the second an already valid cache
(`loadQuotaMs-warm`); the two are never averaged. Android reports `-cold`
only, because geckodriver replaces the on-device profile before every
session.

### Test-time preferences

The profile is built with shortened flush intervals and its `user.js` is
removed after the build, so the manifest's `preferences` apply at test time:

| Preference | Why |
|---|---|
| `dom.quotaManager.caching.checkBuildId=false` | a killed session leaves `.startup-incomplete` behind, which would otherwise drop the cache rows; `si-crash` re-enables it through `browsertime_args` |
| `dom.quotaManager.originWriteQuiescentThresholdMs=500` | flush threshold during the measured sessions |

## Quota usage subtests

Each writes 1 byte (small) or 1 MB (`-large`) of user data and reports
`usage_bytes` from `navigator.storage.estimate()`.

| Subtest | Storage |
|---|---|
| `quota-usage-ls` | localStorage |
| `quota-usage-idb-v` | IndexedDB inline values |
| `quota-usage-idb-eb` | IndexedDB external blobs |
| `quota-usage-cache` | Cache API |
| `quota-usage-fs` | OPFS |
| `quota-usage-all` | all five in one profile; a regression here alone means interference between components |
=======
## Run the suites on CI

To run the storage initialization suite on the four tracked platforms:

    mach try perf --full -q "'browsertime-storage-initialization 'shippable"

| Variation | Query |
|---|---|
| One platform | `-q "test-linux2404-64-shippable/opt-browsertime-storage-initialization"` |
| Android only | `-q "'browsertime-storage-initialization-mobile 'shippable"` |
| Quota usage suite | `-q "'browsertime-quota-usage 'shippable"` |

Task names: `browsertime-storage-initialization`,
`browsertime-storage-initialization-mobile`, `browsertime-quota-usage`,
`browsertime-quota-usage-mobile`; tier 2 on autoland and mozilla-central.
Treeherder symbols `Btime(si)` and `Btime(qu)`. Each task builds its
conditioned profile. Perfherder alerts per `loadQuotaMs-*` subtest; the
quota usage suite alerts at `alert_threshold = 0.01` (CI runs the small
variants only).

## Run a test locally

To run one subtest headless:

    ./mach raptor --browsertime -t si-clean --browsertime-arg headless=true

The geckodriver built with the Firefox under test must be first on `PATH`
(`<objdir>/x86_64-unknown-linux-gnu/<variant>` on Linux) or given with
`--browsertime-geckodriver <path>`.

| Variation | Flags |
|---|---|
| Firefox Profiler profile | `--gecko-profile` |
| Override the customization | `--browsertime-arg 'condprof.customization={"max_urls": 50, "dirty_shutdown": true}'` |
| Another condprof scenario | `--browsertime-arg condprof.scenario=qm_use` |
| Quota usage, all types, 1 MB | `-t quota-usage-all-large` |
| Android (device over adb, Fenix installed) | `--app fenix --binary org.mozilla.fenix` |

A JSON override is merged over the manifest's customization (command-line
keys win); a bare name replaces it. Each customization is cached in
`~/.condprof-cache`; delete the archive to rebuild, for example after
changing the scenario.

## Storage initialization subtests

Every subtest reports `QuotaManager::LoadQuota()` wall-clock time on the
quota manager I/O thread, read from `loadQuotaDurationMs` on
`nsIQuotaManagerServiceInternal` after the test page has loaded. The profile
holds `max_urls` origins (`test-<hash>.localhost`, derived from a fixed
nonce) with one record each, written through the origin's principal; on
desktop it also has a history visit and a tab per origin, so the measured
startup restores a session (lazily by default). Fenix keeps tabs outside
the Gecko profile, so Android profiles hold storage only. The test fails
instead of reporting when the page's origin has no `conditioned` record
(only the scenario writes one) or the quota manager knows a different
number of origins than the customization asked for.

| Subtest | Profile state | `LoadQuota()` path |
|---|---|---|
| `si-clean` | one clean session | cache read, baseline |
| `si-crash` | only session killed, no build id in the cache; `checkBuildId=true` for this subtest | cache rejected, full `InitializeRepository` scan |
| `si-dirty` | clean session, then every origin touched and killed before becoming quiescent | every row dirty, `RestoreAndInitializeOrigin` for each |
| `si-partial` | only session killed after an explicit flush of half the origins (`flush_fraction: 0.5`) | half the rows clean, `RestoreAndInitializeOrigin` for the dirty half |
| `si-nocache` | `storage.sqlite` deleted after the build | full scan, cache repopulated |
| `si-crShut` | writes done, quit requested, killed while `pauseOnIOThreadMs` holds shutdown before `UnloadQuota()` (`dirty_shutdown: "during_shutdown"`) | startup after a crash in shutdown |
| `si-dirtyIdb` | `si-dirty` with IndexedDB | recovery reads IndexedDB client directories |

Rows in `storage.sqlite` are written by the flush timer once an origin has
been write-quiescent for `dom.quotaManager.originWriteQuiescentThresholdMs`
and by `UnloadQuota()` at clean shutdown, which also records the build id.

### Cold and warm

Desktop runs `browser_cycles = 2`: the first cycle measures the state the
scenario built (`loadQuotaMs-cold`), the second an already valid cache
(`loadQuotaMs-warm`); the two are never averaged. Android reports `-cold`
only, because geckodriver replaces the on-device profile before every
session.

### Test-time preferences

The profile is built with shortened flush intervals and its `user.js` is
removed after the build, so the manifest's `preferences` apply at test time:

| Preference | Why |
|---|---|
| `dom.quotaManager.caching.checkBuildId=false` | a killed session leaves `.startup-incomplete` behind, which would otherwise drop the cache rows; `si-crash` re-enables it through `browsertime_args` |
| `dom.quotaManager.originWriteQuiescentThresholdMs=500` | flush threshold during the measured sessions |

## Quota usage subtests

Each writes 1 byte (small) or 1 MB (`-large`) of user data and reports
`usage_bytes` from `navigator.storage.estimate()`. The count is an exact
amount, so a change in either direction is a defect. Perfherder files
regressions only, so the same value is reported twice: `usage_bytes` as
lower-is-better and `usage_bytes-rev` as higher-is-better. Any change
therefore files one regression alert, paired with an improvement in the
other series, which is expected and needs no separate triage.

| Subtest | Storage |
|---|---|
| `quota-usage-ls` | localStorage |
| `quota-usage-idb-v` | IndexedDB inline values |
| `quota-usage-idb-eb` | IndexedDB external blobs |
| `quota-usage-cache` | Cache API |
| `quota-usage-fs` | OPFS |
| `quota-usage-all` | all five in one profile; a regression here alone means interference between components |
>>>>>>> 478f350986c0 (fixup! Bug 2005791 - Add quota usage assertion raptor test. r=#perftest-reviewers,#dom-storage)
