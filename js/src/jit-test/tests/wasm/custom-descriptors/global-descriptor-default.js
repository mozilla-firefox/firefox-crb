// |jit-test| -P wasm_custom_descriptors; skip-if: !wasmCustomDescriptorsEnabled()
// Descriptors created by constant expressions can be used to allocate.

let { exports } = wasmEvalText(`(module
  (rec
    (type $T (descriptor $D) (struct))
    (type $D (describes $T) (struct)))
  (global $d (ref (exact $D)) (struct.new_default $D))
  (func (export "make") (result anyref)
    (struct.new_default_desc $T (global.get $d)))
)`);

let o = exports.make();
gc();
assertEq(Object.getPrototypeOf(o), null);
assertEq(o.x, undefined);
