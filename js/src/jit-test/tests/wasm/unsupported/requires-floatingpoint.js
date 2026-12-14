// |jit-test| skip-if: !getBuildConfiguration("arm"); --arm-hwcap=idiva

// Wasm should be unavailable in this configuration: no floating point.
assertEq(typeof WebAssembly, "undefined");
