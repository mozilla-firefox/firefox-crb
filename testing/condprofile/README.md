# Conditioned Profile

This project provides a command-line tool that is used to generate and maintain
a collection of Gecko profiles.

Unlike testing/profiles, the **conditioned profiles** are a collection of full
Gecko profiles that are dynamically updated every day.

Each profile is created or updated using a **scenario** and a
**customization**, and eventually uploaded as an artifact in TaskCluster.

The goal of the project is to build a collection of profiles that we can use in
our performance or functional tests instead of the empty profile that we
usually create on the fly with **mozprofile**.

Having a collection of realistic profiles we can use when running some tests
gives us the ability to check the impact of user profiles on page loads or
other tests.

A full cycle of how this tool is used in Taskcluster looks like this:

For each combination of scenario, customization and platform:

- grabs an existing profile in Taskcluster
- browses the web using the scenario, via the WebDriver client
- recreates a tarball with the updated profile
- uploads it as an index artifact into TaskCluster - maintains a changelog of each change

It's based on the Arsenic webdriver client <https://github.com/HDE/arsenic>

The project provides two **Mach** commands to interact with the conditioned
profile:

- **fetch-condprofile**: downloads a conditioned profile and deecompress it
- **run-condprofile**: runs on or all conditioned profiles scenarii locally

# How to download a conditioned profile

From the root of your Firefox checkout, run:

```
$ ./mach fetch-condprofile
```

This will grab the latest conditioned profile for your platform. But
you can also grab a specific profile built from any scenario or platform.

You can look at all the options with --help

# How to run a conditioned profile

If you want to play a scenario locally to modify it, run for example:

```
$ ./mach run-condprofile --scenario settled --visible /path/to/generated/profile
```

The project will run a webdriver session against Firefox and generate the profile.
You can look at all the options with --help

# Architecture

The conditioned profile project is organized into webdriver **scenarii** and
**customization** files.

## Scenarii

Scenarii are coroutines registered under a unique name in condprof/scenarii/\_\_init\_\_.py.

They get a **session** object and some **options**.

The scenario can do whatever it wants with the browser, through the webdriver session
instance.

See Arsenic's [API documentation](https://arsenic.readthedocs.io/en/latest/reference/session.html) for the session class.

Adding a new scenario is done by adding a module in condprof/scenarii/
and register it in condprof/scenarii/\_\_init\_\_.py

A scenario module can also declare these module-level constants:

| Constant | Purpose |
|---|---|
| `DEFAULT_CUSTOMIZATION` | Base customization used when `--customization` is a JSON override without a `customization` key; a plain string assignment, since condprof reads it without importing the module |
| `ORIGIN_PORT` | Fixed port of the local server behind the scenario's synthetic origins |
| `ORIGIN_ROUTES` | Pages that server answers with, keyed by first path component |

### Chrome scripts

The browser runs with Marionette system access (`--allow-system-access`
for geckodriver on desktop, `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1` in the
GeckoView configuration on Android), so a scenario can run privileged
JavaScript through `condprof.helpers.execute_async_script`, which switches
to the chrome context for the call. Scenarios use this to populate a profile
without any network: storage for an origin is written through its principal
(`Services.scriptSecurityManager.createContentPrincipalFromOrigin` with
`Services.domStorageManager`, a `Cu.Sandbox` for IndexedDB, Cache API and
OPFS, `Services.qms.persist`), and on desktop `SessionStore.setBrowserState`
and `PlacesUtils.history.insertMany` give the profile its tabs and history.
Fenix keeps tab state outside the Gecko profile, so Android profiles carry
storage only.

On Android the profile is pushed where the app can open it with a raw path:
`/data/data/<package>/test_root` on rooted devices, as geckodriver's "app"
storage does, and `/sdcard/Download/condprof` otherwise, which scoped storage
leaves open to the app. Pass `remote_test_root` to `Runner` or
`get_or_build_profile` to pick another directory. Geckodriver only connects
to the running app there, so condprof ends every step with
`Services.startup.quit` from a chrome script, waits for the process to go
away, and launches the app again for the next step after pushing the
`user.js` that step's prefs went into; each step is a clean shutdown unless
the scenario kills the app itself.

### Synthetic origins

Scenarios that need many origins use hosts under `.localhost`, which Gecko
resolves to the loopback address without DNS and treats as a secure
context, so `http://test-<hash>.localhost:<port>/` gets IndexedDB, Cache
API and OPFS over plain HTTP. The scenario declares `ORIGIN_PORT` and
`ORIGIN_ROUTES`; `condprof.scenarii.get_origin_server` returns a
`condprof.origin_server.OriginServer` for them, which a harness starts
when a test navigates to those origins (profile builds write storage by
principal and do not need it). The port is part of the origin, so it is
fixed per scenario and a test must use the same one the profile was built
for. On Android the harness opens an `adb reverse` for the port so the
device reaches the server on the host.

## Customization

A customization is a configuration file that can be used to set some
prefs in the browser and install some webextensions.

Customizations are JSON files. The built-in ones live in
`condprof/customization/`, but a customization file can live anywhere
in the tree (e.g. under your component's test directory) as long as
callers pass a full or relative path instead of a bare name.

Customization files provide the following keys:

- **name**: the name of the customization
- **addons**: a mapping of add-ons to install.
- **prefs**: a mapping of prefs to set. Firefox copies them into
  `prefs.js`, so they stay in the archived profile even when `user.js`
  is deleted.
- **build_prefs**: a mapping of prefs that only apply while the profile
  is built. They go into `user.js` before the first step, and once every
  step has run they are reset, in both `user.js` and `prefs.js`, to their
  **prefs** value, or cleared when **prefs** does not set them.
- **scenario**: scenario options (see below)
- **keep_cache**: when `true`, the browser cache directories (`cache/`
  and `cache2/`) are kept in the archived profile. Default is `false`.
- **delete_after_build**: a list of glob patterns, relative to the
  profile, for files or directories to delete once every step has run.

A scenario step may also carry its own **delete_after_build** option,
inside the scenario's options, which is applied in addition to the
customization-level list. Both are consumed by condprof and never passed
to the scenario function:

```json
{
   "scenario": [
      {"qm_init": {"max_urls": 100, "delete_after_build": ["storage.sqlite"]}}
   ]
}
```

Profiles built from a customization file are archived under the file's
base name, so a file outside `condprof/customization/` needs a name that
no other customization uses. The archive name does not depend on the
file's content: after editing a customization file, delete the archives
built from it from the local profile cache, or bump the `version` of the
override objects that use it as their base (see below).

### Scenario options

The **scenario** key accepts two formats.

The simple format is a mapping of scenario names to option dicts:

```json
{
   "scenario": {
      "heavy": {"max_urls": 10}
   }
}
```

The multi-step format is a list of steps. Each step is a single-key
mapping of a scenario name to its options. This runs the steps in
order, each in its own browser session:

```json
{
   "scenario": [
      {"full": {"max_urls": 150}},
      {"settled": {"max_urls": 100, "max_tabs": 50}}
   ]
}
```

A step can also include a **prefs** key. These preferences are appended
to the profile's `user.js` before the browser starts for that step, apply
to the remaining steps too, and are reset after the build like
**build_prefs**:

```json
{
   "scenario": [
      {
         "full": {"max_urls": 150},
         "prefs": {"dom.storage.enabled": true}
      }
   ]
}
```

### Overriding a customization

Instead of a name or a path, the `--customization` argument also
accepts a JSON object. The optional **customization** key names the
base file; the remaining keys are overrides applied on top of it:

```json
{
   "customization": "qm_init",
   "max_urls": 100,
   "build_prefs": {"dom.quotaManager.maxOriginsToSaveInOneBatch": 10},
   "scenario/0/qm_init/storage_api": "idb"
}
```

Overrides are merged into the base leaf by leaf: an object value only
changes the keys it names, so the `build_prefs` above keep every other
pref of the base. A key containing `/` is an exact
[dpath](https://pypi.org/project/dpath/) path into the file, and creates
the leaf if it does not exist. A key without `/` is matched against every
leaf with that name, wherever it sits, and every match is replaced; when
it matches none, the leaf is created in every object that matches its
parent, which is how an override adds a pref the base does not set.

Lists are leaves and are replaced whole, with one exception: when both the
base **scenario** and the override are lists of steps, each new step
inherits the options of the base step with the same scenario name. A
`null` value deletes the keys it matches rather than setting them to null.
A key that matches nothing at all is added at the top level and a warning
is logged, since that usually means a typo; a value that is not an object
but only matches objects is an error.

When **customization** is omitted, the base is the `DEFAULT_CUSTOMIZATION`
declared by the scenario module, if any.

Profiles built from an override object are cached under a hash of the
object rather than under the base name, so different overrides never
share an archive.

For example, to build the `qm_init` scenario with 50 origins and a
dirty shutdown:

```
$ ./mach run-condprofile --scenario qm_init \
    --customization '{"max_urls": 50, "dirty_shutdown": true}' /tmp/archives
```

### Local profile cache

Profiles downloaded by `condprof.client.get_profile` are kept in
`~/.condprof-cache`, named by `get_profile_archive_name`. Passing
`run_local=True` to `get_profile` only looks there and raises
`ProfileNotFoundError` on a miss, with no network access.

Harnesses that build profiles on the fly use
`condprof.runner.get_or_build_profile`: it returns a cached profile when
one exists for the scenario and customization, and otherwise builds it
with `Runner`, and saves the result into the cache through
`condprof.client.save_profile_to_cache`. Delete the archive from
`~/.condprof-cache` to force a rebuild.

### Example

In this example, we install uBlock, set a pref, and pass the
**max_urls** option to the **heavy** scenario.

```json
{
   "name": "intermediate",
   "addons":{
      "uBlock":"https://addons.mozilla.org/firefox/downloads/file/3361355/ublock_origin-1.21.2-an+fx.xpi"
   },
   "prefs":{
      "accessibility.tabfocus": 9
   },
   "scenario": {
      "heavy": {"max_urls": 10}
   }
}
```
