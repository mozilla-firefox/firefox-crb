(bolt)=

# BOLT

[BOLT](https://github.com/llvm/llvm-project/tree/main/bolt) is a post-link
optimizer. It rewrites an already linked binary using a profile of how the
binary runs: it reorders basic blocks and functions, and moves cold code away
from hot code. Where [PGO](/build/buildsystem/pgo.md) guides the compiler,
BOLT works on the final machine code, so the two combine.

Firefox only applies BOLT to libxul, on desktop Linux, on x86-64 and AArch64.

## Requirements

- clang and lld. Configure fails with `--enable-link-for-bolt` otherwise.
- `llvm-bolt` and `merge-fdata`. They ship with the clang toolchain installed
  by `./mach bootstrap`.

## Building

Add to your mozconfig:

```
ac_add_options --enable-link-for-bolt
```

`--enable-link-for-bolt` changes the build in two ways:

- libxul is linked with `--emit-relocs`, which keeps the static relocations
  BOLT needs to move functions.
- relrhack hides the relative relocations from BOLT, which needs them to
  update the pointers to the functions it moves. So libxul is linked with
  `relrhack --defer-hack`, and `mach bolt-profile` and `mach bolt-optimize`
  apply relrhack to what BOLT writes, with `relrhack --hack`. Until then,
  libxul only runs with a glibc that supports packed relative relocations
  (2.36 or later).

Then build as usual, with `./mach build`. The result isn't optimized yet: BOLT
runs as two separate steps after the build.

## Profiling

```
$ ./mach bolt-profile
```

It builds a copy of libxul that counts every branch with `llvm-bolt -instrument`,
runs Firefox headless with it on the PGO training corpus, through
{searchfox}`build/pgo/profileserver.py` (see
[PGO in CI](/build/buildsystem/pgo.md#pgo-in-ci) for its content), and merges
the profiles of all processes with `merge-fdata` into
`$objdir/dist/bolt/libxul.fdata`. The PGO training in CI also runs JetStream 3
from the extended corpus: pass its directory with `--extended-corpus` to profile
the same code.

Firefox processes usually end with `_exit()`, which skips the exit hook of the
instrumentation, so a watcher process dumps the counters once the process is
gone. Indirect calls aren't instrumented. Building the instrumented libxul
needs about 30GB of memory; arguments after `--` go to `llvm-bolt`, for example
`./mach bolt-profile -- -no-threads` to use less.

An `.fdata` profile is only valid for the exact libxul it was collected on, and
`bolt-profile` refuses to profile a libxul that BOLT already rewrote. With an
`--output` ending in `.yaml`, the profile is converted to the YAML format,
which records a hash of each basic block: BOLT can then match it to a later
build of libxul.

`--binary` profiles a Firefox outside of a build directory, with the tools from
the `PATH` or `$MOZ_FETCHES_DIR/clang/bin`. Its libxul must come from an
`--enable-link-for-bolt` build and keep its symbols and relocations, so
packages, which are stripped by default, only work when built with
`--disable-install-strip`.
The profile then goes to a `bolt` directory next to libxul.

## Optimizing

```
$ ./mach bolt-optimize
```

It rewrites `$objdir/dist/bin/libxul.so` in place, and moves the linker output
to `$objdir/dist/bolt/libxul.so`, outside `dist/bin` so that it is neither
packaged nor symbolicated. Running it again starts from that copy, so a new
profile can be applied without relinking.

It uses `$objdir/dist/bolt/libxul.fdata` by default. `--profile` takes another
profile, such as a `.yaml` one collected on an earlier build, which BOLT
matches to this libxul with `-infer-stale-profile`.

By default, BOLT updates the debug info to match the new code layout, so that
debuggers and crash symbols keep working. For libxul, this needs about 30GB of
memory. `--no-debug-info` drops the debug info instead, and BOLT then needs a
few GB. Arguments after `--` go to `llvm-bolt`, for example
`./mach bolt-optimize -- -debug-thread-count=2` to update the debug info with
fewer threads and less memory.

## Limitations

- Hand-written assembly, such as dav1d's, has jump tables in `.rodata` that
  BOLT can't attribute to functions, so profiling uses `-strict=0`. BOLT leaves
  those functions as they are, and doesn't instrument dav1d's, which crash once
  instrumented.
- BOLT runs with `-lite`, which only rewrites the functions that have a
  profile. It can't be combined with `-use-old-text`, so the rewritten code
  goes to a new segment and libxul grows.
- On AArch64, conditional branches only reach ±1MB, so splitting the cold
  blocks of the hot functions away from them adds stubs to the cold paths:
  about 350,000 for libxul, against about 1,300 with `-split-functions` off.
  They didn't make a measurable difference on Speedometer 3.

## Android

BOLT can't be used on Android yet, so `--enable-link-for-bolt` isn't available
there:

- `relrhack --hack` only handles desktop libraries, where it renames the RELR
  tags. Without relrhack, clang links Android libraries with
  `--pack-dyn-relocs=android` below API level 28, and Firefox targets API
  level 26. BOLT can't read packed Android
  relocations (`DT_ANDROID_RELA`), which hold libxul's 485,000 relative
  relocations in 1.7MB. Linking without packing would make libxul much larger.
  `--pack-dyn-relocs=relr`, which BOLT supports, needs API level 30.
- `llvm-bolt -instrument` crashes when the first `.fini_array` entry is a
  symbolic relocation or a packed one, which is the case for libxul. The
  symbolic case is fixed in
  [llvm-project#252050](https://github.com/llvm/llvm-project/pull/252050),
  which the clang toolchain has a backport of.
- On AArch64, clang links with `--fix-cortex-a53-843419`, so `llvm-bolt` needs
  `--drop-cortex-a53-843419-veneers` to remove the veneers lld adds.
- The instrumentation runtime has to be built against bionic. The clang
  toolchain only has the glibc one.
- `bolt-profile` runs Firefox on the host. Profiling would have to happen on an
  emulator or a device instead, like the Android PGO training does.
- BOLT doesn't support 32-bit ARM, so armv7 builds can't use it at all.

## BOLT in CI

The Linux x86-64 and AArch64 builds that use the PGO profile (the shippable
builds) are configured with `--enable-link-for-bolt`. Collecting a
profile and optimizing libxul happen in different tasks, so that the build
doesn't run the training: each mozilla-central push collects a profile, and
the builds of the next push optimize their libxul with it. In the diagram, each
frame is a task, and blue boxes are the steps it runs.

```{mermaid}
:caption: The bolt-profile task of a mozilla-central push profiles the libxul of its build, and the build of the next push optimizes its libxul with that profile.

---
config:
  flowchart:
    wrappingWidth: 400
---
%% wrappingWidth works around https://github.com/mermaid-js/mermaid/issues/5785,
%% which makes Firefox drop labels containing long words.
flowchart TD
    subgraph build["build-linux64-shippable, push N-1"]
        link["Link libxul<br/><i>PGO, --emit-relocs, relrhack --defer-hack</i>"]
        optimize["mach bolt-optimize<br/><i>with the profile of push N-2, then relrhack --hack</i>"]
        package["Package<br/>Crash symbols"]
    end
    subgraph profile["bolt-profile-linux64-shippable, push N-1"]
        instrument["llvm-bolt -instrument"]
        train["profileserver.py<br/><i>PGO training corpus</i>"]
        merge["merge-fdata<br/>Conversion to YAML"]
    end
    subgraph later["build-linux64-shippable, push N"]
        link2["Link libxul"]
        optimize2["mach bolt-optimize<br/><i>-infer-stale-profile</i>"]
        package2["Package<br/>Crash symbols"]
    end
    link -- "1: libxul.so" --> optimize
    optimize -- "2: optimized libxul.so" --> package
    optimize -- "3: libxul.so.prebolt.tar.zst" --> instrument
    package -- "4: target.tar.xz" --> train
    instrument -- "5: instrumented libxul.so" --> train
    train -- "6: libxul.PID.fdata" --> merge
    merge -- "7, 8: libxul.yaml.xz" --> optimize2
    link2 -- "libxul.so" --> optimize2
    optimize2 -- "optimized libxul.so" --> package2
    classDef step fill:#dbeafe,stroke:#1e40af,color:#1a1a1a
    class link,optimize,package,instrument,train,merge,link2,optimize2,package2 step
```

1. The build links libxul, and {searchfox}`build/moz-automation.mk` runs
   `mach bolt-optimize --profile-task` before packaging.
2. `bolt-optimize` downloads the profile of the previous push, rewrites libxul
   with it, updating the debug info, and applies relrhack, so that the package
   and the crash symbols get the optimized libxul. Without a profile, libxul
   isn't optimized, and only goes through relrhack.
3. `bolt-optimize` also uploads the libxul it started from, without debug
   info, as `libxul.so.prebolt.tar.zst`.
4. The `bolt-profile` tasks run on mozilla-central pushes. They fetch the
   package of the build of their push, and put that libxul in it, through
   {searchfox}`taskcluster/scripts/misc/run-bolt-profile.sh`.
5. `mach bolt-profile` instruments libxul and runs Firefox headless on the PGO
   training corpus. libxul didn't go through relrhack, which needs a glibc
   with support for packed relative relocations (2.36 or later) on the worker.
6. Each Firefox process writes its own profile.
7. `merge-fdata` merges them, and the result is converted to the YAML format
   and published as `libxul.yaml.xz`.
8. With `use-bolt-profile: previous-push`, in
   {searchfox}`taskcluster/kinds/build/linux.yml`, the decision task looks up
   the `bolt-profile` task of the previous push in its graph, or of the closest
   of the 5 previous pushes that has one, and passes its task ID in
   `MOZ_BOLT_PROFILE_TASK_ID`, so that the task definition records the profile.
   `bolt-optimize` waits up to 20 minutes for that task to complete, and leaves
   libxul unoptimized if it doesn't, so that a failed profile doesn't hold the
   build. The libxul of the build differs from the profiled one, and
   `-infer-stale-profile` matches the profile to it using the hash of each
   basic block that the YAML format records.

Unlike PGO profiles, BOLT profiles describe machine code, so each architecture
has its own `bolt-profile` task and index. The AArch64 build is cross-compiled
on x86-64, where `llvm-bolt` optimizes its libxul, but the
`bolt-profile-linux64-aarch64-shippable` task runs the training on an AArch64
worker, with the `llvm-bolt` of the AArch64 clang toolchain.

### Beta, release and ESR

The shippable builds of beta, release and ESR always use a profile of their
own push (`use-bolt-profile: same-push`), so that it matches their code and a
missing profile doesn't ship an unoptimized libxul. A `bolt-input-build` task
first builds the same libxul, without a profile, a `bolt-input-profile` task
profiles it like `bolt-profile` does, and the shippable build depends on it.
This adds a build and a training run, about 70 minutes, to the critical path
of these pushes.

Other branches don't use a profile. `use-bolt-profile` also takes the index
path of a `bolt-profile` task, such as
`gecko.v2.mozilla-central.revision.REV.firefox.linux64-bolt-profile`, to pin a
profile, for example on try. The build logs show how much of the profile
matched, in the `BOLT-INFO: inference found an exact match` line of
`bolt-optimize`.

## Performance

With a profile from an earlier push, BOLT reduces the taken branches of the
training run by about 27% on x86-64 and 35% on AArch64. On Speedometer 3, it
improved the score by 2.3% on x86-64, measured with Raptor, and by 6.2% on
AArch64, measured by alternating runs of headless Firefox with and without
BOLT on an AArch64 build worker, as CI has no AArch64 Linux performance tests.

### BOLT and context-sensitive PGO

Don't combine BOLT with
[context-sensitive PGO](/build/buildsystem/pgo.md#context-sensitive-pgo). On
Linux x86-64, with the same base revision, Speedometer 3 improved over regular
PGO by 1.2% with context-sensitive PGO alone and by 2.8% with BOLT alone, but
only by 2.4% with both: the combination is slower than BOLT alone, and costs an
extra build and training run.

- Most of what context-sensitive PGO adds is a better layout of the hot code:
  branch weights for each inlined copy of a function decide which blocks fall
  through and which ones are moved away. BOLT reorders the blocks and functions
  of the linked libxul again, from a profile of the machine code, and
  overrides that layout. The rest of the gain, mostly inlining and register
  allocation, is small.
- The BOLT profile comes from the libxul of an earlier build, and
  `-infer-stale-profile` has to match it to the current one. Context-sensitive
  PGO adds a second training to each build, whose counts change more of the
  generated code from one build to the next, so fewer basic blocks match
  exactly (74% instead of 76% in the measurement above) and BOLT has less
  accurate data to work with.

Context-sensitive PGO remains useful where BOLT isn't available, such as
Windows and macOS.
