// |jit-test| -P wasm_custom_descriptors; skip-if: !wasmCustomDescriptorsEnabled()
// JS must not be able to put a subtype where an exact reference is expected.

let types = `
  (rec
    (type $S (sub (descriptor $D) (struct)))
    (type $D (sub (describes $S) (struct))))
  (rec
    (type $T (sub $S (descriptor $E) (struct (field i64))))
    (type $E (sub $D (describes $T) (struct))))
  (type $f (sub (func)))
  (type $g (sub $f (func)))`;

let { exports } = wasmEvalText(`(module
  ${types}
  (func $f (export "f") (type $f))
  (func $g (export "g") (type $g))
  (global (export "d") (ref $D) (struct.new $D))
  (global (export "e") (ref $E) (struct.new $E))
)`);
let d = exports.d.value;
let e = exports.e.value;
let { f, g } = exports;

for (let [type, good, bad] of [
  ["(ref null (exact $D))", d, e],
  ["(ref (exact $D))", d, e],
  ["(ref null (exact $f))", f, g],
]) {
  let init = type.includes("null") ? "" : "(global.get $init)";
  let ins = wasmEvalText(`(module
    ${types}
    (import "env" "init" (global $init ${type}))
    (global (export "global") (mut ${type}) (global.get $init))
    (table (export "table") 1 ${type} (global.get $init))
    (func (export "param") (param ${type}))
  )`, { env: { init: good } }).exports;

  ins.param(good);
  ins.global.value = good;
  ins.table.set(0, good);
  ins.table.grow(1, good);
  for (let fn of [
    () => ins.param(bad),
    () => { ins.global.value = bad; },
    () => ins.table.set(0, bad),
    () => ins.table.grow(1, bad),
  ]) {
    assertErrorMessage(fn, TypeError, /can only pass|bad type/);
  }

  // The value of an imported global.
  assertErrorMessage(() => wasmEvalText(`(module
    ${types}
    (import "env" "g" (global ${type}))
  )`, { env: { g: bad } }), Error, /./);

  // The result of an imported function.
  let result = wasmEvalText(`(module
    ${types}
    (import "env" "make" (func $make (result ${type})))
    (func (export "run") (drop (call $make)))
  )`, { env: { make: () => bad } }).exports;
  assertErrorMessage(() => result.run(), TypeError, /can only pass|bad type/);
}
