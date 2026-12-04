(pgo)=

# Profile Guided Optimization

{abbr}`PGO (Profile Guided Optimization)` is the process of adding
probes to a compiled binary, running said binary, then using the
run-time information to *recompile* the binary to make it faster.

## How PGO Builds Work

The supported interface for invoking a PGO build is to add `MOZ_PGO=1` to
configure flags and then build. e.g. in your mozconfig:

```
ac_add_options MOZ_PGO=1
```

Then:

```
$ ./mach build
```

This is roughly equivalent to:

```
#. Perform a build with *--enable-profile-generate* in $topobjdir/instrumented
#. Perform a run of the instrumented binaries with build/pgo/profileserver.py
#. Perform a build with *--enable-profile-use* in $topobjdir
```

## PGO in CI

In CI, the three steps are separate tasks, for each platform:

```{mermaid}
flowchart LR
    instr["instrumented-build-*<br/>--enable-profile-generate"]
    profile["generate-profile-*<br/>training run"]
    final["build-*-shippable<br/>--enable-profile-use"]
    instr -- "instrumented binary" --> profile
    profile -- "merged.profdata" --> final
```

1. `instrumented-build-*` builds Firefox with instrumentation.
2. `generate-profile-*` runs `build/pgo/profileserver.py` on that build. It
   serves `build/pgo/index.html` locally, which loads a fixed corpus:
   - [layout and form pages](https://searchfox.org/firefox-main/rev/04739ed73236cc66af22c18efbf8451012af2241/build/pgo/index.html#211)
   - [SunSpider](https://searchfox.org/firefox-main/rev/04739ed73236cc66af22c18efbf8451012af2241/build/pgo/index.html#222)
   - [Talos singletons](https://searchfox.org/firefox-main/rev/04739ed73236cc66af22c18efbf8451012af2241/build/pgo/index.html#249)
   - [Speedometer](https://searchfox.org/firefox-main/rev/04739ed73236cc66af22c18efbf8451012af2241/build/pgo/index.html#299)
   - [Web Audio](https://searchfox.org/firefox-main/rev/04739ed73236cc66af22c18efbf8451012af2241/build/pgo/index.html#313)
   - [image decoding](https://searchfox.org/firefox-main/rev/04739ed73236cc66af22c18efbf8451012af2241/build/pgo/index.html#318)
   - [JetStream 3](https://searchfox.org/firefox-main/rev/04739ed73236cc66af22c18efbf8451012af2241/build/pgo/index.html#332), from the
     [`pgo-extended-corpus`](https://searchfox.org/firefox-main/rev/04739ed73236cc66af22c18efbf8451012af2241/taskcluster/kinds/fetch/benchmarks.yml#54)
     fetch

   The task fails if the training run doesn't finish or reports an error, if
   Firefox crashes, or if the log contains `LLVM Profile Error`. Each process
   writes a `.profraw` file, and `llvm-profdata merge` combines them into
   `merged.profdata`.
3. `build-*-shippable` (and `build-*-nightlyasrelease`) rebuilds Firefox with
   that profile.

### sccache and PGO

- The instrumented build uses sccache only outside release branches, such as
  on try and autoland (`use-sccache` is keyed by release level in
  `taskcluster/kinds/instrumented-build/kind.yml`). On release branches,
  nothing proves that a cached object came from a trusted build. A tampered
  object could make the training run write a malformed profile, which would
  then need a bug in clang to change the final build (bug 1583368).
- The build that uses the profile never uses sccache: the
  `use_profile_data` transform rejects `use-sccache` on such tasks. The
  profile changes on every push, and it is part of the cache key, so the cache
  would only miss.
