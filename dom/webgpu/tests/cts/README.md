# WebGPU CTS vendor checkout

This directory contains the following:

```sh
.
├── README.md # You are here!
├── checkout/ # Our vendored copy of WebGPU CTS (TypeScript sources, with `patches/` applied)
├── moz.yaml # `mach vendor` manifest
├── patches/ # Firefox-specific patches applied to `checkout/` during vendoring
└── vendor/ # Rust binary crate that generates WPT tests from `checkout/`
```

The generated WPT tests (compiled JavaScript and HTML) live in
`testing/web-platform/mozilla/tests/webgpu/`, and their expectations live in
`testing/web-platform/mozilla/meta/webgpu/`.

## Re-vendoring

Re-vendor with `mach vendor`, from the root of the Firefox tree:

```sh
./mach vendor dom/webgpu/tests/cts/moz.yaml                   # update to the latest upstream commit
./mach vendor dom/webgpu/tests/cts/moz.yaml --revision <hash> # update to a specific commit
```

This requires `cargo`, `node`, and `npm`. Following `moz.yaml`, it:

1. fetches the upstream CTS into `checkout/`,
2. applies the patches in `patches/`,
3. runs the `vendor/` crate, which builds the CTS with upstream's `npm run wpt` (which uses Babel to
   compile the TypeScript to JavaScript) and splits the output into one WPT test file per CTS spec
   file,
4. replaces `testing/web-platform/mozilla/tests/webgpu/` with the result.

Updatebot runs this weekly. Test expectations are not updated by re-vendoring; update them
separately.
