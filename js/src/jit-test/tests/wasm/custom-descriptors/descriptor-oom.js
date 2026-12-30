// |jit-test| -P wasm_custom_descriptors; skip-if: !wasmCustomDescriptorsEnabled() || !('oomTest' in this)
// Creating a descriptor object also creates the shape it holds, which must not
// be left null when that fails.

let binary = wasmTextToBinary(`(module
  (import "env" "proto" (global $proto externref))
  (rec
    (type $S (descriptor $S.desc) (struct (field $v (mut i32))))
    (type $S.desc (describes $S) (struct (field externref))))
  (func (export "test") (result (ref $S))
    (struct.new_desc $S (i32.const 1)
      (struct.new $S.desc (global.get $proto))))
  (func (export "testDefault") (result (ref $S))
    (struct.new_default_desc $S
      (struct.new_default $S.desc))))`);
let module = new WebAssembly.Module(binary);

oomTest(() => {
  let proto = {};
  let { exports } = new WebAssembly.Instance(module, { env: { proto } });
  assertEq(Object.getPrototypeOf(exports.test()), proto);
  assertEq(Object.getPrototypeOf(exports.testDefault()), null);
});

// The same through constant expressions.
let constBinary = wasmTextToBinary(`(module
  (import "env" "proto" (global $proto externref))
  (rec
    (type $S (descriptor $S.desc) (struct (field $v (mut i32))))
    (type $S.desc (describes $S) (struct (field externref))))
  (global $desc (ref (exact $S.desc)) (struct.new $S.desc (global.get $proto)))
  (global (export "s") (ref $S)
    (struct.new_desc $S (i32.const 1) (global.get $desc)))
  (global (export "t") (ref $S)
    (struct.new_default_desc $S (global.get $desc))))`);
let constModule = new WebAssembly.Module(constBinary);

oomTest(() => {
  let proto = {};
  let { exports } = new WebAssembly.Instance(constModule, { env: { proto } });
  assertEq(Object.getPrototypeOf(exports.s.value), proto);
  assertEq(Object.getPrototypeOf(exports.t.value), proto);
});
