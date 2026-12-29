// |jit-test| -P wasm_custom_descriptors; test-also=--wasm-compiler=optimizing; test-also=--wasm-compiler=baseline; skip-if: !wasmCustomDescriptorsEnabled()

let many = "(field i64)".repeat(40);
let zeros = "(i64.const 0)".repeat(40);

function test(pad, padArgs) {
  let protoA = {};
  let protoB = {};
  let { exports } = wasmEvalText(`(module
    (import "env" "a" (global $a externref))
    (import "env" "b" (global $b externref))
    (rec
      (type $S (sub (descriptor $D) (struct (field (mut i32)) ${pad})))
      (type $D (sub (describes $S) (struct (field externref)))))
    (rec
      (type $T (sub $S (descriptor $E) (struct (field (mut i32)) ${pad})))
      (type $E (sub $D (describes $T) (struct (field externref)))))
    (type $plain (struct (field i32)))
    (type $array (array i32))

    (global $da (export "da") (ref (exact $D)) (struct.new $D (global.get $a)))
    (global $db (export "db") (ref (exact $D)) (struct.new $D (global.get $b)))
    (global $ea (export "ea") (ref (exact $E)) (struct.new $E (global.get $a)))

    (func (export "newD") (param externref) (result anyref)
      (struct.new $D (local.get 0)))
    (func (export "newDefaultD") (result anyref)
      (struct.new_default $D))
    (func (export "new") (param i32 (ref null (exact $D))) (result anyref)
      (struct.new_desc $S (local.get 0) ${padArgs} (local.get 1)))
    (func (export "newDefault") (param (ref null (exact $D))) (result anyref)
      (struct.new_default_desc $S (local.get 0)))
    (func (export "newT") (param i32) (result anyref)
      (struct.new_desc $T (local.get 0) ${padArgs} (global.get $ea)))

    (func (export "getDesc") (param (ref null $S)) (result anyref)
      (ref.get_desc $S (local.get 0)))

    (func (export "cast") (param anyref (ref null $D)) (result anyref)
      (ref.cast_desc_eq (ref $S) (local.get 0) (local.get 1)))
    (func (export "castNull") (param anyref (ref null $D)) (result anyref)
      (ref.cast_desc_eq (ref null $S) (local.get 0) (local.get 1)))
    (func (export "castExact") (param anyref (ref null (exact $D))) (result anyref)
      (ref.cast_desc_eq (ref (exact $S)) (local.get 0) (local.get 1)))

    ;; Source types that let the casts skip the object checks.
    (func (export "castEq") (param eqref (ref null $D)) (result anyref)
      (ref.cast_desc_eq (ref $S) (local.get 0) (local.get 1)))
    (func (export "castStruct") (param structref (ref null $D)) (result anyref)
      (ref.cast_desc_eq (ref $S) (local.get 0) (local.get 1)))
    (func (export "castNullStruct") (param structref (ref null $D)) (result anyref)
      (ref.cast_desc_eq (ref null $S) (local.get 0) (local.get 1)))

    (func (export "newPlain") (result anyref)
      (struct.new $plain (i32.const 1)))
    (func (export "newArray") (result anyref)
      (array.new_default $array (i32.const 4)))

    ;; With other values on the stack, so that the branch has to move results.
    (func (export "brShuffle") (param anyref (ref null $D)) (result i32)
      (block $l (result i32 (ref $S))
        (i32.const 100)
        (i32.const 7)
        (br_on_cast_desc_eq $l anyref (ref $S) (local.get 0) (local.get 1))
        (drop)
        (drop)
        (drop)
        (return (i32.const 0)))
      (drop))
    (func (export "brFailShuffle") (param anyref (ref null $D)) (result i32)
      (block $l (result i32 anyref)
        (i32.const 100)
        (i32.const 7)
        (br_on_cast_desc_eq_fail $l anyref (ref $S) (local.get 0) (local.get 1))
        (drop)
        (drop)
        (drop)
        (return (i32.const 0)))
      (drop))

    (func (export "br") (param anyref (ref null $D)) (result i32)
      (block $l (result (ref $S))
        (br_on_cast_desc_eq $l anyref (ref $S) (local.get 0) (local.get 1))
        (drop)
        (return (i32.const 0)))
      (struct.get $S 0))
    (func (export "brNull") (param anyref (ref null $D)) (result i32)
      (block $l (result (ref null $S))
        (br_on_cast_desc_eq $l anyref (ref null $S) (local.get 0) (local.get 1))
        (drop)
        (return (i32.const 0)))
      (drop)
      (i32.const 1))
    (func (export "brFail") (param anyref (ref null $D)) (result i32)
      (block $l (result anyref)
        (br_on_cast_desc_eq_fail $l anyref (ref $S) (local.get 0) (local.get 1))
        (return (struct.get $S 0)))
      (drop)
      (i32.const -1))
  )`, { env: { a: protoA, b: protoB } });

  let { da, db, ea } = exports;
  let { cast, castNull, castExact, br, brNull, brFail, getDesc } = exports;
  let { castEq, castStruct, castNullStruct, brShuffle, brFailShuffle } =
    exports;

  assertEq(Object.getPrototypeOf(exports.newD(null)), null);

  for (let i = 1; i < 200; i++) {
    let s = exports.new(i, da.value);
    let s2 = exports.newDefault(db.value);
    let t = exports.newT(i);

    assertEq(Object.getPrototypeOf(s), protoA);
    assertEq(Object.getPrototypeOf(s2), protoB);
    assertEq(Object.getPrototypeOf(t), protoA);
    assertEq(getDesc(s), da.value);
    assertEq(getDesc(s2), db.value);
    assertEq(getDesc(t), ea.value);

    for (let f of [cast, castNull]) {
      assertEq(f(s, da.value), s);
      assertEq(f(t, ea.value), t);
    }
    assertEq(castExact(s, da.value), s);
    assertEq(castEq(s, da.value), s);
    assertEq(castStruct(s, da.value), s);
    assertEq(castNullStruct(t, ea.value), t);
    assertEq(castNullStruct(null, da.value), null);
    assertEq(brShuffle(s, da.value), 7);
    assertEq(brShuffle(s, db.value), 0);
    assertEq(brFailShuffle(s, db.value), 7);
    assertEq(brFailShuffle(s, da.value), 0);
    assertEq(castNull(null, da.value), null);
    assertEq(br(s, da.value), i);
    assertEq(br(t, ea.value), i);
    assertEq(br(s, db.value), 0);
    assertEq(br(null, da.value), 0);
    assertEq(br(da.value, da.value), 0);
    assertEq(brNull(null, da.value), 1);
    assertEq(brNull(s, da.value), 1);
    assertEq(brNull(s, db.value), 0);
    assertEq(brFail(s, da.value), i);
    assertEq(brFail(s, db.value), -1);
  }

  // Being used as a prototype gives an object a new shape.
  let used = exports.new(5, da.value);
  Object.create(used).x = 1;
  Object.create(used);
  for (let i = 0; i < 2; i++) {
    assertEq(cast(used, da.value), used);
    assertEq(br(used, da.value), 5);
    assertEq(br(used, db.value), 0);
    assertErrorMessage(() => cast(used, db.value), WebAssembly.RuntimeError,
                       /bad cast/);
    gc();
  }

  let s = exports.new(1, da.value);
  let t = exports.newT(1);
  for (let [ref, desc] of [
    [s, db.value], [t, da.value], [s, ea.value], [da.value, da.value], [1, da.value],
  ]) {
    assertErrorMessage(() => cast(ref, desc), WebAssembly.RuntimeError, /bad cast/);
    assertErrorMessage(() => castNull(ref, desc), WebAssembly.RuntimeError, /bad cast/);
  }
  assertErrorMessage(() => cast(null, da.value), WebAssembly.RuntimeError, /bad cast/);

  // The exact casts rely on JS not being able to pass a subtype's descriptor.
  assertErrorMessage(() => castExact(t, ea.value), TypeError, /bad type/);
  assertErrorMessage(() => exports.new(1, ea.value), TypeError, /bad type/);

  // Values with no descriptor: arrays, other structs, and JS values.
  let plain = exports.newPlain();
  let array = exports.newArray();
  for (let ref of [plain, array, {}, Object.create(s), "s", 1.5, 2**40, true,
                   Symbol()]) {
    for (let desc of [da.value, ea.value]) {
      assertErrorMessage(() => cast(ref, desc), WebAssembly.RuntimeError, /bad cast/);
      assertErrorMessage(() => castNull(ref, desc), WebAssembly.RuntimeError, /bad cast/);
      assertEq(br(ref, desc), 0);
      assertEq(brNull(ref, desc), 0);
      assertEq(brShuffle(ref, desc), 0);
      assertEq(brFailShuffle(ref, desc), 7);
    }
  }
  for (let ref of [plain, array]) {
    assertErrorMessage(() => castEq(ref, da.value), WebAssembly.RuntimeError, /bad cast/);
  }
  assertErrorMessage(() => castEq(1, da.value), WebAssembly.RuntimeError, /bad cast/);
  assertErrorMessage(() => castStruct(plain, da.value), WebAssembly.RuntimeError, /bad cast/);
  assertErrorMessage(() => castStruct(null, da.value), WebAssembly.RuntimeError, /bad cast/);
  assertErrorMessage(() => castNullStruct(plain, da.value), WebAssembly.RuntimeError, /bad cast/);

  // A null descriptor traps even if the reference would fail the cast.
  for (let f of [cast, castNull, br, brNull, brFail]) {
    for (let ref of [s, null, 1]) {
      assertErrorMessage(() => f(ref, null), WebAssembly.RuntimeError,
                         /dereferencing null pointer/);
    }
  }
  for (let f of [() => exports.new(1, null), () => exports.newDefault(null),
                 () => getDesc(null)]) {
    assertErrorMessage(f, WebAssembly.RuntimeError, /dereferencing null pointer/);
  }
}

test("", "");
// With out-of-line storage.
test(many, zeros);
