// JIT entries accept only the exact type for an exact parameter.

let e = wasmEvalText(`(module
  (rec
    (type $a (sub (descriptor $av) (struct)))
    (type $av (sub (describes $a) (struct))))
  (rec
    (type $b (sub $a (descriptor $bv) (struct)))
    (type $bv (sub $av (describes $b) (struct))))
  (global $av (ref (exact $av)) (struct.new $av))
  (global $bv (ref (exact $bv)) (struct.new $bv))
  (func (export "newA") (result anyref) (struct.new_desc $a (global.get $av)))
  (func (export "newB") (result anyref) (struct.new_desc $b (global.get $bv)))
  (func (export "exact") (param (ref (exact $a))) (result i32) (i32.const 1))
  (func (export "inexact") (param (ref null $a)) (result i32) (i32.const 1))
)`).exports;

let a = e.newA();
let b = e.newB();
for (let i = 0; i < 100; i++) {
  assertEq(e.exact(a), 1);
  assertEq(e.inexact(a), 1);
  assertEq(e.inexact(b), 1);
  assertEq(e.inexact(null), 1);
  for (let v of [b, null, {}]) {
    assertErrorMessage(() => e.exact(v), TypeError, /./);
  }
}
