// |jit-test| -P wasm_custom_descriptors; skip-if: !wasmCustomDescriptorsEnabled()
// A descriptor may itself be described. Here $M describes $D, which describes
// $S, so a $D object gets its own shape from $M and holds the shape for $S.

// Enough fields to need out-of-line storage.
let fields = "(field (mut i64))".repeat(40);
let zeros = "(i64.const 0)".repeat(40);

let sProto = {};
let dProto = {};
let { exports } = wasmEvalText(`(module
  (import "env" "s" (global $s externref))
  (import "env" "d" (global $d externref))
  (rec
    (type $S (descriptor $D) (struct ${fields}))
    (type $D (describes $S) (descriptor $M) (struct (field externref)))
    (type $M (describes $D) (struct (field externref))))

  (global $m (ref (exact $M)) (struct.new $M (global.get $d)))
  (global $x (ref (exact $D)) (struct.new_desc $D (global.get $s) (global.get $m)))
  (global (export "constant") (ref $S) (struct.new_desc $S ${zeros} (global.get $x)))
  (global (export "constantDefault") (ref $S) (struct.new_default_desc $S (global.get $x)))
  (global (export "constantD") (ref $D)
    (struct.new_default_desc $D (global.get $m)))

  (func (export "newM") (result anyref)
    (struct.new $M (global.get $d)))
  (func (export "newD") (param anyref) (result anyref)
    (struct.new_desc $D (global.get $s) (ref.cast (ref null (exact $M)) (local.get 0))))
  (func (export "newS") (param anyref) (result anyref)
    (struct.new_default_desc $S (ref.cast (ref null (exact $D)) (local.get 0))))
  (func (export "descOfS") (param anyref) (result anyref)
    (ref.get_desc $S (ref.cast (ref $S) (local.get 0))))
  (func (export "descOfD") (param anyref) (result anyref)
    (ref.get_desc $D (ref.cast (ref $D) (local.get 0))))
  (func (export "castD") (param anyref anyref) (result anyref)
    (ref.cast_desc_eq (ref $D)
      (local.get 0)
      (ref.cast (ref null $M) (local.get 1))))
  (func (export "isDOf") (param anyref anyref) (result i32)
    (block $yes (result (ref $D))
      (br_on_cast_desc_eq $yes anyref (ref $D)
        (local.get 0)
        (ref.cast (ref null $M) (local.get 1)))
      (return (i32.const 0)))
    (drop)
    (i32.const 1)))`, { env: { s: sProto, d: dProto } });

function check({ m, d, s }) {
  assertEq(Object.getPrototypeOf(m), null);
  assertEq(Object.getPrototypeOf(d), dProto);
  assertEq(Object.getPrototypeOf(s), sProto);
  assertEq(exports.descOfS(s), d);
  assertEq(exports.descOfD(d), m);
  assertEq(exports.castD(d, m), d);
  assertEq(exports.isDOf(d, m), 1);

  let other = exports.newM();
  assertEq(exports.isDOf(d, other), 0);
  assertErrorMessage(() => exports.castD(d, other),
                     WebAssembly.RuntimeError, /bad cast/);
}

function make() {
  let m = exports.newM();
  let d = exports.newD(m);
  return { m, d, s: exports.newS(d) };
}

let constantS = exports.constant.value;
let constantD = exports.descOfS(constantS);
check({ m: exports.descOfD(constantD), d: constantD, s: constantS });
assertEq(exports.descOfS(exports.constantDefault.value), constantD);
assertEq(Object.getPrototypeOf(exports.constantD.value), dProto);
assertEq(exports.descOfD(exports.constantD.value), exports.descOfD(constantD));

assertErrorMessage(() => exports.newD(null), WebAssembly.RuntimeError,
                   /dereferencing null pointer/);
assertErrorMessage(() => exports.newS(null), WebAssembly.RuntimeError,
                   /dereferencing null pointer/);

let kept = [];
for (let i = 0; i < 10; i++) {
  kept.push(make());
}
// Using a descriptor as a JS prototype replaces its shape.
for (let { d } of kept) {
  assertEq(Object.getPrototypeOf(Object.create(d)), d);
}
gc(this, "shrinking");
kept.forEach(check);

if ("gczeal" in this) {
  for (let [mode, frequency] of [[14, 3], [7, 1], [2, 1]]) {
    gczeal(mode, frequency);
    let all = [make(), make()];
    gczeal(0);
    all.forEach(check);
  }
}
