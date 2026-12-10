// |jit-test| module; skip-if: true || !wasmIsSupported() || getBuildConfiguration("release_or_beta"); --enable-wasm-esm-integration

// XXX: Disabled because index export names are stored as index keys in the
// module environment's property map. See CreateEnvironmentShapeForModuleExports.

// An export name that is an array index ("0") works both as a named import
// and as a property of the namespace object.

import { "0" as zero } from "exports-index-name.wasm";
import * as ns from "exports-index-name.wasm";

assertEq(zero(), 7);
assertEq(ns[0], zero);
assertEq(JSON.stringify(Object.keys(ns)), '["0"]');
