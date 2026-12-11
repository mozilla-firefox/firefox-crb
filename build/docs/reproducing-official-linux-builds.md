(reproducing-official-linux-builds)=

# Rebuilding an Official Linux Build

This page explains how to rebuild the Linux x86_64 Firefox that Mozilla ships,
for example the one in the `packages.mozilla.org` APT repository, with the same
configuration, toolchains and {ref}`PGO <pgo>` profile data, so that a locally
patched build differs from the official one only by your patch.

## Where the configuration comes from

Every official build is a Taskcluster task, and its definition is public. It
lists everything the build uses:

- `payload.image`: the Docker image the build runs in, built from
  `taskcluster/docker/`.
- `payload.env.MOZCONFIG`: the mozconfig, `browser/config/mozconfigs/linux64/release`
  for release builds.
- `payload.env.MOZ_FETCHES`: the toolchains (`clang`, `rustc`, `cbindgen`,
  `nasm`, `node`, the sysroots, ...) as artifacts of the toolchain tasks that
  CI built them in.
- `profdata.tar.xz` in `MOZ_FETCHES`: the PGO profile data of the
  `generate-profile-linux64-shippable/opt` task, `merged.profdata` and
  `en-US.log`, which {searchfox}`build/mozconfig.common` passes to configure
  when `TASKCLUSTER_PGO_PROFILE_USE` is set.
- The other variables in `payload.env`, such as `MOZ_BUILD_DATE`,
  `SOURCE_DATE_EPOCH` and the update and MAR channels.

These tasks and artifacts are public, and expire about a year after they were
created, so this works for recent releases.

## Finding the build task of a release

Builds are indexed by the Git revision they were built from. Release tags are
named `FIREFOX_<version>_RELEASE`, with dots replaced by underscores:

```shell
$ git fetch origin tag FIREFOX_162_0_RELEASE
$ REV=$(git rev-parse 'FIREFOX_162_0_RELEASE^{commit}')
$ curl -s https://firefox-ci-tc.services.mozilla.com/api/index/v1/task/gecko.v2.mozilla-release.shippable.revision.$REV.firefox.linux64-opt
```

The `taskId` in the answer is the build task, whose definition is at
`https://firefox-ci-tc.services.mozilla.com/api/queue/v1/task/<taskId>`. For
Beta, use `mozilla-beta` instead of `mozilla-release`, and for ESR, for
example `mozilla-esr153`.

## Rebuilding with a patch

`mach taskgraph load-task` runs a task locally in its own Docker image, with
its environment and fetches. With `--develop`, it uses your local checkout
instead of cloning the revision the task was built from. It needs Docker.

1. Check out the release revision and apply your patch:

   ```shell
   $ git checkout $REV
   $ git apply my-fix.patch
   ```

2. Start the build task interactively. The directory mounted at
   `/builds/worker/artifacts` receives the build output:

   ```shell
   $ mkdir -p ../artifacts
   $ ./mach taskgraph load-task --develop --interactive \
       --volume $(realpath ../artifacts):/builds/worker/artifacts <taskId>
   ```

   This downloads the Docker image and every artifact in `MOZ_FETCHES`, then
   opens a shell in the container.

3. The `get-secrets` action fetches Mozilla's API keys, which are only
   available in CI. Skip it and give configure placeholder key files instead:

   ```shell
   $ export MOZHARNESS_ACTIONS=build
   $ for f in gls-gapi.data sb-gapi.data mozilla-desktop-geoloc-api.key; do
       echo try-build-has-no-secrets > /builds/$f
     done
   ```

   Features that need these keys, such as Google Safe Browsing and the
   geolocation services, don't work unless you use keys of your own.

4. Run the build:

   ```shell
   $ exec-task
   ```

   The build uses cross-language LTO and needs a lot of memory and time. When
   it is done, `target.tar.xz` is in `../artifacts`.

## Building a Debian package

The `repackage-deb` task makes the `.deb` from the build with
{searchfox}`mach repackage deb <python/mozbuild/mozbuild/repackaging/deb.py>`,
which runs `dpkg-buildpackage`:

```shell
$ ./mach repackage deb --input ../artifacts/target.tar.xz --output firefox.deb \
    --arch x86_64 --templates browser/installer/linux/app/debian \
    --version 162.0 --build-number 1 --product firefox --release-type release
```

The official package is made in the `debian12-repackage` image, which runs
`dpkg-buildpackage` in a chroot of the Debian release that the build's sysroot
is based on, so that the package dependencies match that baseline. Elsewhere,
`mach repackage deb` needs `debhelper`, and it computes the dependencies from
the system it runs on.

For releases, the package version is `<version>~build<build-number>`, for
example `162.0~build1`. APT needs a pin, or a higher `--build-number` than the
official package's, to prefer your package.

## What still differs

- Official builds embed Mozilla's API keys, see above.
- Official packages are signed, and their tarballs come from the
  `build-signing` task.
- Builds aren't fully reproducible yet. The `reproducible-linux64` tasks in
  {searchfox}`taskcluster/kinds/diffoscope/reproducible.yml` compare
  `linux64-shippable/opt` with `linux64-reproduced/opt`, a second build of the
  same revision with the same PGO profile data, on mozilla-central.
