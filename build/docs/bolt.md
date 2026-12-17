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
