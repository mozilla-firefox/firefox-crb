# QuotaManager Performance Testing

Two raptor/browsertime suites: the storage initialization tests (`si-*`)
time `QuotaManager::LoadQuota()` for profiles left in different states; the
quota usage tests (`quota-usage-*`) assert the byte counts
`navigator.storage.estimate()` reports. Both run against a conditioned
profile that condprof populates from a chrome script (no network), and
navigate to one synthetic `http://test-<hash>.localhost:<port>/` origin
served by the support class.

## Compare a change before and after on CI

To measure a quota manager change, push the test stack without the change
(base) and with the change cherry-picked on top (new), each with:

    mach try perf --full --single-run -t si-dirty \
        -q "'browsertime-storage-initialization 'shippable"

Then open the two try revisions in [PerfCompare](https://perf.compare/)
(framework `browsertime`), or:

    https://perf.compare/compare-results?baseRev=<base>&baseRepo=try&newRev=<new>&newRepo=try&framework=13

Compare `loadQuotaMs-cold`; `-warm` measures an already valid cache.

| Variation | Flags |
|---|---|
| Other subtests | `-t si-clean si-nocache si-crash` |
| Several replicates per push | `--rebuild 5` |
| Desktop only | `-q "'browsertime-storage-initialization 'shippable !android"` |
| Android only | `-q "'browsertime-storage-initialization-mobile 'shippable"` |
| Quick Linux/Windows `opt` check (no PGO; not comparable with Perfherder) | `-q "'browsertime-storage-initialization !shippable !nightlyasrelease"` |
| Origin count other than 1000 | `--extra-args 'browsertime-arg=condprof.customization={"max_urls":500}'` |

`-q "... 'shippable"` selects the four platforms Perfherder tracks: Linux
64-bit, macOS AArch64, Windows 64-bit, Android AArch64 (Fenix, Samsung A55).
A bare `storage-initialization` query also schedules the `opt` and
`nightlyasrelease` variants and their builds. `--platforms` is ignored
together with `--full`. The default `mach try perf` comparison (without
`--single-run`) pushes a base at `origin/main`, where these tests do not
exist.

## Customize a CI run

To override a subtest's customization on CI, pass it through `--extra-args`:

    --extra-args 'browsertime-arg=condprof.customization={"max_urls":500,"persisted":true}'

| Rule | Detail |
|---|---|
| No spaces in the JSON | `PERF_FLAGS` is split on whitespace |
| One `browsertime-arg` per push | mozharness keeps one value per key |
| Applies to every selected subtest and every step of multi-step subtests | keys without `/` are glob overrides |

Knobs of the `qm_init` scenario (storage initialization):

| Key | Effect | Default |
|---|---|---|
| `max_urls` | number of origins | 1000; 100 on Android, set by `customization_overrides` in the mobile manifest |
| `max_tabs` | tabs in the saved session (desktop only) | 100 |
| `storage_api` | `"ls"`, `"idb"`, `"cache"` or `"fs"`; the test reads the record the last step wrote with it | `"ls"` |
| `flush_fraction` | write back the metadata of only this leading fraction of the origins through one explicit flush round, leaving the rest dirty; needs the periodic flush disabled by a build pref | unset |
| `dirty_shutdown` | kill the browser instead of shutting down cleanly: `true` once the writes are done, `"during_shutdown"` after asking the browser to quit | `false` |
| `kill_delay_ms` | wait before the kill in the `"during_shutdown"` mode; must stay under the `shutdown.pauseOnIOThreadMs` pref holding the shutdown | 10000 |
| `persisted` | mark every origin persisted | `false` |
| `restore_on_demand` | `false` loads every restored tab at startup instead of the selected one | `true` |
| `idle_time_ms` | pause before shutdown | 1000 |

Knobs of the `qm_use` scenario (quota usage): `storage_types` (list of
`ls`, `idb-v`, `idb-eb`, `cache`, `fs`), `data_size_bytes`, `idle_time_ms`.

Measured locally (Linux debug build, one replicate), to pick an origin
count:

| LoadQuota cold, ms | 250 | 500 | 750 | 1000 |
|---|---:|---:|---:|---:|
| si-clean | 7 | 13 | 12 | 17 |
| si-nocache | 30 | 65 | 111 | 146 |
| si-dirty | 28 | 62 | 103 | 126 |

Profile build time is 16-20 s for one step and 31-40 s for `si-dirty`
regardless of the origin count.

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
`browsertime-quota-usage-mobile`; tier 2, Treeherder symbols `Btime(si)` and
`Btime(qu)`. Each task builds its conditioned profile.

The storage initialization suite measures how long the quota manager takes
at browser startup to recover and pre-load the storage metadata of the
origins in the profile. The time grows with the number of origins, and with
few origins fixed costs dominate, so the test needs a large number of
origins to be meaningful: 1000 on desktop, and 100 on Android, where pushing
the profile to the device limits the count. Relatively large variation
between runs is expected. The tasks run on autoland and Perfherder
alerts per `loadQuotaMs-*` subtest at `alert_threshold = 2.0` (percent).

The quota usage suite detects when an implementation change alters the
usage the quota manager reports for the same data, a change that mandates a
metadata reset. The reported usage should not vary at all between runs. The
tasks run on autoland, small and large variants alike, and alert at
`alert_threshold = 0.01`, so any change alerts.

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
desktop it also has a history visit per origin and a tab for each of the
first `max_tabs` origins, so the measured startup restores a session (lazily
by default). Fenix keeps tabs outside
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
