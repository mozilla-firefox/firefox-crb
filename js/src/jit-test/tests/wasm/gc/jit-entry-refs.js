// Calls from JS with anyref parameters and typed reference results, repeated so
// that they are compiled with JIT entries and inlined into JS callers.

let { exports: e } = wasmEvalText(`(module
  (type $s (struct (field i32)))
  (type $a (array i32))
  (type $f (func (result i32)))

  (func (export "identity") (param anyref) (result anyref) local.get 0)
  ;; The non-nullable parameter keeps this one off the JIT entry.
  (func (export "slowIdentity") (param anyref (ref extern)) (result anyref)
    local.get 0)
  (func $kind (export "kind") (param anyref) (result i32)
    (if (ref.is_null (local.get 0)) (then (return (i32.const 0))))
    (if (ref.test (ref i31) (local.get 0))
      (then (return (i31.get_s (ref.cast (ref i31) (local.get 0))))))
    (if (ref.test (ref $s) (local.get 0))
      (then (return (struct.get $s 0 (ref.cast (ref $s) (local.get 0))))))
    (i32.const -1))
  (func (export "many")
    (param anyref anyref anyref anyref anyref anyref anyref anyref anyref anyref)
    (result anyref)
    local.get 9)

  (func (export "struct") (param i32) (result (ref $s))
    (struct.new $s (local.get 0)))
  (func (export "maybeStruct") (param i32) (result (ref null $s))
    (if (result (ref null $s)) (local.get 0)
      (then (struct.new $s (local.get 0)))
      (else (ref.null $s))))
  (func (export "array") (result (ref $a))
    (array.new_default $a (i32.const 3)))
  (func $one (type $f) i32.const 1)
  (elem declare func $one)
  (func (export "func") (result (ref $f)) (ref.func $one))
  (func (export "maybeFunc") (param i32) (result (ref null $f))
    (if (result (ref null $f)) (local.get 0)
      (then (ref.func $one))
      (else (ref.null $f))))
)`);

// Non-nullable parameters still reject null.
let { exports: nn } = wasmEvalText(`(module
  (func (export "any") (param (ref any)))
  (func (export "extern") (param (ref extern)))
)`);
for (let f of [nn.any, nn.extern]) {
  for (let i = 0; i < 2000; i++) {
    f(1);
  }
  for (let i = 0; i < 100; i++) {
    assertErrorMessage(() => f(null), TypeError, /cannot pass null/);
  }
}

const values = [
  null, undefined, 0, 1, -1, 0x3fffffff, 0x40000000, -0x40000000,
  -0x40000001, 0.5, -0, NaN, Infinity, 2 ** -1074, true, false, "", "a",
  Symbol.iterator, 10n, {}, [], function () {}, e.struct(7), e.array(),
];

for (let value of values) {
  let expected = e.slowIdentity(value, {});
  let expectedKind = value === null ? 0 : e.kind(expected);
  for (let i = 0; i < 100; i++) {
    assertEq(e.identity(value), expected);
    assertEq(e.kind(value), expectedKind);
    assertEq(e.many(1, 2, 3, 4, 5, 6, 7, 8, 9, value), expected);
  }
}
assertEq(e.identity(), undefined);
assertEq(e.kind(5), 5);
assertEq(e.kind(e.struct(7)), 7);

// One call site that sees every kind of value.
for (let i = 0; i < 2000; i++) {
  let value = values[i % values.length];
  assertEq(e.identity(value), e.slowIdentity(value, {}));
}

for (let i = 0; i < 2000; i++) {
  assertEq(e.kind(e.struct(i)), i);
  assertEq(e.maybeStruct(0), null);
  assertEq(e.kind(e.maybeStruct(i & 1)), i & 1);
  assertEq(e.kind(e.array()), -1);
  assertEq(e.func()(), 1);
  assertEq(e.func(), e.maybeFunc(1));
  assertEq(e.maybeFunc(0), null);
}

// Few enough parameters for the call to be inlined, with several arguments that
// each need an allocation to be converted.
let { exports: boxes } = wasmEvalText(`(module
  (type $anys (array anyref))
  (func (export "pack")
    (param anyref anyref anyref anyref anyref anyref anyref anyref)
    (result (ref $anys))
    (array.new_fixed $anys 8 (local.get 0) (local.get 1) (local.get 2)
      (local.get 3) (local.get 4) (local.get 5) (local.get 6) (local.get 7)))
  (func (export "get") (param anyref i32) (result anyref)
    (array.get $anys (ref.cast (ref $anys) (local.get 0)) (local.get 1)))
)`);

function pack(i) {
  return boxes.pack(i + 0.5, i + 1.5, true, false, BigInt(i), -0, "s" + i,
                    i + 2.5);
}
for (let i = 0; i < 3000; i++) {
  let packed = pack(i);
  if (i % 100 == 0) {
    minorgc();
  }
  let expected = [i + 0.5, i + 1.5, true, false, BigInt(i), -0, "s" + i,
                  i + 2.5];
  for (let j = 0; j < expected.length; j++) {
    assertEq(boxes.get(packed, j), expected[j]);
  }
}
