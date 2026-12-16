// "js/string" is the builtin set name for "wasm:js/string", and "js-string" is
// a legacy alias for "wasm:js-string". Both are enabled separately.

const moduleText = `(module
  (import "wasm:js/string" "length" (func $length (param externref) (result i32)))
  (import "wasm:js-string" "length" (func $lengthLegacy (param externref) (result i32)))
  (func (export "length") (param externref) (result i32)
    local.get 0
    call $length)
  (func (export "lengthLegacy") (param externref) (result i32)
    local.get 0
    call $lengthLegacy)
)`;
const bytes = wasmTextToBinary(moduleText);

function importNames(builtins) {
  const mod = new WebAssembly.Module(bytes, {builtins});
  return WebAssembly.Module.imports(mod).map(i => i.module);
}

assertEq(JSON.stringify(importNames([])),
         '["wasm:js/string","wasm:js-string"]');
assertEq(JSON.stringify(importNames(["js/string"])), '["wasm:js-string"]');
assertEq(JSON.stringify(importNames(["js-string"])), '["wasm:js/string"]');
assertEq(JSON.stringify(importNames(["js/string", "js-string"])), '[]');

// Both names refer to the same builtins.
{
  const {exports} = new WebAssembly.Instance(
      new WebAssembly.Module(bytes, {builtins: ["js/string", "js-string"]}), {});
  assertEq(exports.length("hello"), 5);
  assertEq(exports.lengthLegacy("hello"), 5);
  assertErrorMessage(() => exports.length(1), WebAssembly.RuntimeError,
                     /bad cast/);
  assertErrorMessage(() => exports.lengthLegacy(1), WebAssembly.RuntimeError,
                     /bad cast/);
}

// Only the enabled name is treated as a builtin; the other must be provided.
{
  const mod = new WebAssembly.Module(bytes, {builtins: ["js/string"]});
  const {exports} = new WebAssembly.Instance(mod, {
    "wasm:js-string": {length: () => 42},
  });
  assertEq(exports.length("abc"), 3);
  assertEq(exports.lengthLegacy("abc"), 42);
}

// Requesting the same name twice is an error, but each alias once is fine.
assertErrorMessage(
    () => new WebAssembly.Module(bytes, {builtins: ["js/string", "js/string"]}),
    TypeError, /duplicate/);
assertErrorMessage(
    () => new WebAssembly.Module(bytes, {builtins: ["js-string", "js-string"]}),
    TypeError, /duplicate/);

// Validation also respects both names.
assertEq(WebAssembly.validate(bytes, {builtins: ["js/string", "js-string"]}),
         true);
const badText = `(module
  (import "wasm:js/string" "length" (func (param i32) (result i32)))
)`;
assertEq(WebAssembly.validate(wasmTextToBinary(badText), {builtins: ["js/string"]}),
         false);
assertEq(WebAssembly.validate(wasmTextToBinary(badText), {builtins: ["js-string"]}),
         true);

