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

libxul is then linked with `--emit-relocs`, which keeps the static relocations
BOLT needs to move functions and update the pointers to them. relrhack hides
the packed relative relocations of libxul from the dynamic section, but the
static relocations cover the same pointers, so BOLT runs on libxul after
relrhack.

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

- relrhack doesn't hide the packed relative relocations of Android libraries
  from the dynamic section, unlike on desktop, so that recent versions of
  Android can apply them. BOLT hasn't been tested on such libraries.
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
builds) are configured with `--enable-link-for-bolt`. On mozilla-central, beta,
release and ESR, they optimize their libxul with a profile collected on their
own push, so that it matches their code. Collecting it happens in other tasks:
a `bolt-input-build` task builds the same libxul, a `bolt-profile` task
profiles it, and the shippable build depends on that task. In the diagram, each
frame is a task, and blue boxes are the steps it runs.

```{mermaid}
:caption: The bolt-profile task profiles the libxul of the bolt-input-build task, and the shippable build of the same push optimizes its libxul with that profile.

---
config:
  flowchart:
    wrappingWidth: 400
---
%% wrappingWidth works around https://github.com/mermaid-js/mermaid/issues/5785,
%% which makes Firefox drop labels containing long words.
flowchart TD
    subgraph input["bolt-input-build-linux64-shippable"]
        link["Link libxul<br/><i>PGO, --emit-relocs, relrhack</i>"]
        package["Package"]
    end
    subgraph profile["bolt-profile-linux64-shippable"]
        instrument["llvm-bolt -instrument"]
        train["profileserver.py<br/><i>PGO training corpus</i>"]
        merge["merge-fdata<br/>Conversion to YAML"]
    end
    subgraph build["build-linux64-shippable"]
        link2["Link libxul<br/><i>PGO, --emit-relocs, relrhack</i>"]
        optimize["mach bolt-optimize<br/><i>-infer-stale-profile</i>"]
        package2["Package<br/>Crash symbols"]
    end
    link -- "1: libxul.so" --> package
    link -- "2: libxul.so.prebolt.tar.zst" --> instrument
    package -- "3: target.tar.xz" --> train
    instrument -- "4: instrumented libxul.so" --> train
    train -- "5: libxul.PID.fdata" --> merge
    merge -- "6, 7: libxul.yaml.xz" --> optimize
    link2 -- "libxul.so" --> optimize
    optimize -- "8: optimized libxul.so" --> package2
    classDef step fill:#dbeafe,stroke:#1e40af,color:#1a1a1a
    class link,package,instrument,train,merge,link2,optimize,package2 step
```

1. The `bolt-input-build` task is a copy of the shippable build, without a
   BOLT profile, so its libxul isn't optimized.
2. Before packaging, {searchfox}`build/moz-automation.mk` runs
   `mach bolt-optimize`, which uploads libxul without debug info, as
   `libxul.so.prebolt.tar.zst`.
3. The `bolt-profile` task fetches the package, and puts that libxul in it,
   through {searchfox}`taskcluster/scripts/misc/run-bolt-profile.sh`.
4. `mach bolt-profile` instruments libxul and runs Firefox headless on the PGO
   training corpus.
5. Each Firefox process writes its own profile.
6. `merge-fdata` merges them, and the result is converted to the YAML format
   and published as `libxul.yaml.xz`.
7. With `use-bolt-profile: same-push`, in
   {searchfox}`taskcluster/kinds/build/linux.yml`, the shippable build depends
   on the `bolt-profile` task, and gets its task ID in
   `MOZ_BOLT_PROFILE_TASK_ID`. A failed profile blocks the build, instead of
   shipping an unoptimized libxul.
8. `mach bolt-optimize --profile-task` downloads the profile and rewrites
   libxul with it, updating the debug info, before packaging and dumping the
   crash symbols.

This adds a build and a training run, about 70 minutes, to the critical path
of these pushes.

Unlike PGO profiles, BOLT profiles describe machine code, so each architecture
has its own `bolt-profile` task and index. The AArch64 build is cross-compiled
on x86-64, where `llvm-bolt` optimizes its libxul, but the
`bolt-profile-linux64-aarch64-shippable` task runs the training on an AArch64
worker, with the `llvm-bolt` of the AArch64 clang toolchain.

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
