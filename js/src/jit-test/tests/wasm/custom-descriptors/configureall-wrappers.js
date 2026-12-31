// |jit-test| -P wasm_custom_descriptors; skip-if: !wasmCustomDescriptorsEnabled()
// Configured methods and constructors with various numbers of parameters.

const N = 11;
let protos = Array.from({ length: N }, () => ({}));
let constructors = {};
wasmEvalText(`(module
  (import "p" "0" (global $p0 (ref extern)))
  (import "p" "1" (global $p1 (ref extern)))
  (import "p" "2" (global $p2 (ref extern)))
  (import "p" "3" (global $p3 (ref extern)))
  (import "p" "4" (global $p4 (ref extern)))
  (import "p" "5" (global $p5 (ref extern)))
  (import "p" "6" (global $p6 (ref extern)))
  (import "p" "7" (global $p7 (ref extern)))
  (import "p" "8" (global $p8 (ref extern)))
  (import "p" "9" (global $p9 (ref extern)))
  (import "p" "10" (global $p10 (ref extern)))
  (import "env" "constructors" (global $c externref))
  (type $prototypes (array (mut externref)))
  (type $functions (array (mut funcref)))
  (type $data (array (mut i8)))
  (type $configureAll (func (param (ref null $prototypes))
                            (param (ref null $functions))
                            (param (ref null $data))
                            (param externref)))
  (import "wasm:js/prototypes" "configureAll" (func $configureAll (type $configureAll)))
  (func $c0  (result i32) (i32.const 0)) (func $c1 (param i32) (result i32) (i32.const 1)) (func $c2 (param i32 i32) (result i32) (i32.const 2)) (func $c3 (param i32 i32 i32) (result i32) (i32.const 3)) (func $c4 (param i32 i32 i32 i32) (result i32) (i32.const 4)) (func $c5 (param i32 i32 i32 i32 i32) (result i32) (i32.const 5)) (func $c6 (param i32 i32 i32 i32 i32 i32) (result i32) (i32.const 6)) (func $c7 (param i32 i32 i32 i32 i32 i32 i32) (result i32) (i32.const 7)) (func $c8 (param i32 i32 i32 i32 i32 i32 i32 i32) (result i32) (i32.const 8)) (func $c9 (param i32 i32 i32 i32 i32 i32 i32 i32 i32) (result i32) (i32.const 9)) (func $c10 (param i32 i32 i32 i32 i32 i32 i32 i32 i32 i32) (result i32) (i32.const 10))
  (func $m0 (param externref) (result i32) (i32.const 0)) (func $m1 (param externref i32) (result i32) (i32.const 0) (i32.add (i32.mul (i32.const 3)) (local.get 1))) (func $m2 (param externref i32 i32) (result i32) (i32.const 0) (i32.add (i32.mul (i32.const 3)) (local.get 1)) (i32.add (i32.mul (i32.const 3)) (local.get 2))) (func $m3 (param externref i32 i32 i32) (result i32) (i32.const 0) (i32.add (i32.mul (i32.const 3)) (local.get 1)) (i32.add (i32.mul (i32.const 3)) (local.get 2)) (i32.add (i32.mul (i32.const 3)) (local.get 3))) (func $m4 (param externref i32 i32 i32 i32) (result i32) (i32.const 0) (i32.add (i32.mul (i32.const 3)) (local.get 1)) (i32.add (i32.mul (i32.const 3)) (local.get 2)) (i32.add (i32.mul (i32.const 3)) (local.get 3)) (i32.add (i32.mul (i32.const 3)) (local.get 4))) (func $m5 (param externref i32 i32 i32 i32 i32) (result i32) (i32.const 0) (i32.add (i32.mul (i32.const 3)) (local.get 1)) (i32.add (i32.mul (i32.const 3)) (local.get 2)) (i32.add (i32.mul (i32.const 3)) (local.get 3)) (i32.add (i32.mul (i32.const 3)) (local.get 4)) (i32.add (i32.mul (i32.const 3)) (local.get 5))) (func $m6 (param externref i32 i32 i32 i32 i32 i32) (result i32) (i32.const 0) (i32.add (i32.mul (i32.const 3)) (local.get 1)) (i32.add (i32.mul (i32.const 3)) (local.get 2)) (i32.add (i32.mul (i32.const 3)) (local.get 3)) (i32.add (i32.mul (i32.const 3)) (local.get 4)) (i32.add (i32.mul (i32.const 3)) (local.get 5)) (i32.add (i32.mul (i32.const 3)) (local.get 6))) (func $m7 (param externref i32 i32 i32 i32 i32 i32 i32) (result i32) (i32.const 0) (i32.add (i32.mul (i32.const 3)) (local.get 1)) (i32.add (i32.mul (i32.const 3)) (local.get 2)) (i32.add (i32.mul (i32.const 3)) (local.get 3)) (i32.add (i32.mul (i32.const 3)) (local.get 4)) (i32.add (i32.mul (i32.const 3)) (local.get 5)) (i32.add (i32.mul (i32.const 3)) (local.get 6)) (i32.add (i32.mul (i32.const 3)) (local.get 7))) (func $m8 (param externref i32 i32 i32 i32 i32 i32 i32 i32) (result i32) (i32.const 0) (i32.add (i32.mul (i32.const 3)) (local.get 1)) (i32.add (i32.mul (i32.const 3)) (local.get 2)) (i32.add (i32.mul (i32.const 3)) (local.get 3)) (i32.add (i32.mul (i32.const 3)) (local.get 4)) (i32.add (i32.mul (i32.const 3)) (local.get 5)) (i32.add (i32.mul (i32.const 3)) (local.get 6)) (i32.add (i32.mul (i32.const 3)) (local.get 7)) (i32.add (i32.mul (i32.const 3)) (local.get 8))) (func $m9 (param externref i32 i32 i32 i32 i32 i32 i32 i32 i32) (result i32) (i32.const 0) (i32.add (i32.mul (i32.const 3)) (local.get 1)) (i32.add (i32.mul (i32.const 3)) (local.get 2)) (i32.add (i32.mul (i32.const 3)) (local.get 3)) (i32.add (i32.mul (i32.const 3)) (local.get 4)) (i32.add (i32.mul (i32.const 3)) (local.get 5)) (i32.add (i32.mul (i32.const 3)) (local.get 6)) (i32.add (i32.mul (i32.const 3)) (local.get 7)) (i32.add (i32.mul (i32.const 3)) (local.get 8)) (i32.add (i32.mul (i32.const 3)) (local.get 9))) (func $m10 (param externref i32 i32 i32 i32 i32 i32 i32 i32 i32 i32) (result i32) (i32.const 0) (i32.add (i32.mul (i32.const 3)) (local.get 1)) (i32.add (i32.mul (i32.const 3)) (local.get 2)) (i32.add (i32.mul (i32.const 3)) (local.get 3)) (i32.add (i32.mul (i32.const 3)) (local.get 4)) (i32.add (i32.mul (i32.const 3)) (local.get 5)) (i32.add (i32.mul (i32.const 3)) (local.get 6)) (i32.add (i32.mul (i32.const 3)) (local.get 7)) (i32.add (i32.mul (i32.const 3)) (local.get 8)) (i32.add (i32.mul (i32.const 3)) (local.get 9)) (i32.add (i32.mul (i32.const 3)) (local.get 10)))
  (elem declare func $c0 $m0 $c1 $m1 $c2 $m2 $c3 $m3 $c4 $m4 $c5 $m5 $c6 $m6 $c7 $m7 $c8 $m8 $c9 $m9 $c10 $m10)
  (data $d "\\0b\\7f\\01\\02\\43\\30\\00\\01\\00\\01\\6d\\7f\\01\\02\\43\\31\\00\\01\\00\\01\\6d\\7f\\01\\02\\43\\32\\00\\01\\00\\01\\6d\\7f\\01\\02\\43\\33\\00\\01\\00\\01\\6d\\7f\\01\\02\\43\\34\\00\\01\\00\\01\\6d\\7f\\01\\02\\43\\35\\00\\01\\00\\01\\6d\\7f\\01\\02\\43\\36\\00\\01\\00\\01\\6d\\7f\\01\\02\\43\\37\\00\\01\\00\\01\\6d\\7f\\01\\02\\43\\38\\00\\01\\00\\01\\6d\\7f\\01\\02\\43\\39\\00\\01\\00\\01\\6d\\7f\\01\\03\\43\\31\\30\\00\\01\\00\\01\\6d")
  (func $start
    (call $configureAll
      (array.new_fixed $prototypes 11 (global.get $p0) (global.get $p1) (global.get $p2) (global.get $p3) (global.get $p4) (global.get $p5) (global.get $p6) (global.get $p7) (global.get $p8) (global.get $p9) (global.get $p10))
      (array.new_fixed $functions 22 (ref.func $c0) (ref.func $m0) (ref.func $c1) (ref.func $m1) (ref.func $c2) (ref.func $m2) (ref.func $c3) (ref.func $m3) (ref.func $c4) (ref.func $m4) (ref.func $c5) (ref.func $m5) (ref.func $c6) (ref.func $m6) (ref.func $c7) (ref.func $m7) (ref.func $c8) (ref.func $m8) (ref.func $c9) (ref.func $m9) (ref.func $c10) (ref.func $m10))
      (array.new_data $data $d (i32.const 0) (i32.const 112))
      (global.get $c)))
  (start $start))`,
  { p: protos, env: { constructors } }, { builtins: ["js/prototypes"] });

function expected(n, args) {
  let r = 0;
  for (let i = 0; i < n; i++) {
    r = (Math.imul(r, 3) + (args[i] | 0)) | 0;
  }
  return r;
}

for (let n = 0; n < N; n++) {
  let C = constructors["C" + n];
  let proto = protos[n];
  let m = proto.m;

  for (let [fn, name] of [[m, "m"], [C, "C" + n]]) {
    assertEq(fn.name, name);
    assertEq(fn.length, n);
    assertEq(Object.getOwnPropertyDescriptor(fn, "name").writable, false);
    assertEq(fn.toString().includes("function " + name + "()"), true);
  }
  assertErrorMessage(() => new m(), TypeError, /not a constructor/);

  // Missing and extra arguments.
  let o = Object.create(proto);
  for (let count of [0, n, n + 2]) {
    let args = Array.from({ length: count }, (_, i) => i + 1);
    for (let i = 0; i < 50; i++) {
      assertEq(o.m(...args), expected(n, args));
      assertEq(C(...args), n);
      assertEq(Object.getPrototypeOf(new C(...args)), proto);
    }
  }

  class D extends C {}
  assertEq(Object.getPrototypeOf(new D()), D.prototype);
}
