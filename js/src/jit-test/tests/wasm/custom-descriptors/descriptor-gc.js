// |jit-test| -P wasm_custom_descriptors; skip-if: !wasmCustomDescriptorsEnabled() || !('gczeal' in this)
// Descriptors and the shapes they hold must survive, and follow, any GC that
// happens while descriptors and described objects are allocated.

// Enough fields to need out-of-line storage.
let fields = "(field (mut i64))".repeat(40);
let zeros = "(i64.const 0)".repeat(40);

let text = `(module
  (import "env" "proto" (global $proto externref))
  (rec
    (type $S (descriptor $S.desc) (struct (field (mut i32))))
    (type $S.desc (describes $S) (struct (field externref)))
    (type $L (descriptor $L.desc) (struct ${fields}))
    (type $L.desc (describes $L) (struct (field externref))))
  (global $desc (ref (exact $S.desc)) (struct.new $S.desc (global.get $proto)))
  (global (export "constant") (ref $S)
    (struct.new_desc $S (i32.const 1) (global.get $desc)))
  (func (export "small") (result anyref anyref)
    (local $d (ref null (exact $S.desc)))
    (local.set $d (struct.new $S.desc (global.get $proto)))
    (struct.new_desc $S (i32.const 1) (ref.as_non_null (local.get $d)))
    (local.get $d))
  (func (export "large") (result anyref anyref)
    (local $d (ref null (exact $L.desc)))
    (local.set $d (struct.new $L.desc (global.get $proto)))
    (struct.new_desc $L ${zeros} (ref.as_non_null (local.get $d)))
    (local.get $d))
  (func (export "largeDefault") (result anyref anyref)
    (local $d (ref null (exact $L.desc)))
    (local.set $d (struct.new $L.desc (global.get $proto)))
    (struct.new_default_desc $L (ref.as_non_null (local.get $d)))
    (local.get $d))
  (func (export "descOfSmall") (param anyref) (result anyref)
    (ref.get_desc $S (ref.cast (ref $S) (local.get 0))))
  (func (export "descOfLarge") (param anyref) (result anyref)
    (ref.get_desc $L (ref.cast (ref $L) (local.get 0)))))`;
let module = new WebAssembly.Module(wasmTextToBinary(text));

function run() {
  let proto = {};
  let { exports } = new WebAssembly.Instance(module, { env: { proto } });
  let kept = [];
  for (let i = 0; i < 20; i++) {
    for (let [name, descOf] of [
      ["small", exports.descOfSmall],
      ["large", exports.descOfLarge],
      ["largeDefault", exports.descOfLarge],
    ]) {
      let [object, desc] = exports[name]();
      kept.push({ object, desc, descOf });
    }
  }
  gc(this, "shrinking");
  assertEq(Object.getPrototypeOf(exports.constant.value), proto);
  for (let { object, desc, descOf } of kept) {
    assertEq(Object.getPrototypeOf(object), proto);
    assertEq(descOf(object), desc);
  }
}

// Compacting, nursery and every-allocation collections.
for (let [mode, frequency] of [[14, 7], [14, 2], [7, 1], [2, 1]]) {
  gczeal(mode, frequency);
  run();
  gczeal(0);
}
