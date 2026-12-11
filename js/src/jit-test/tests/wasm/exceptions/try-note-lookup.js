// Exceptions thrown from calls at each nesting depth of try_table, in many
// functions, reach the innermost enclosing handler.

const N = 50;
let funcs = "";
for (let i = 0; i < N; i++) {
  funcs += `
  (func (export "f${i}") (param $w i32) (result i32)
    (call $maybe (local.get $w) (i32.const 5))
    (block $done (result i32)
      (i32.add (i32.const 100)
        (block $outer (result i32)
          (try_table (catch $e $outer)
            (call $maybe (local.get $w) (i32.const 1))
            (br $done
              (i32.add (i32.const 200)
                (block $inner (result i32)
                  (try_table (catch $e $inner)
                    (call $maybe (local.get $w) (i32.const 2)))
                  (call $maybe (local.get $w) (i32.const 3))
                  (br $done (i32.const 0))))))
          unreachable))))`;
}

const { exports } = wasmEvalText(`(module
  (tag $e (export "e") (param i32))
  (func $maybe (param i32 i32)
    (if (i32.eq (local.get 0) (local.get 1))
      (then (throw $e (local.get 1)))))
  ${funcs}
)`);

for (let i = 0; i < N; i++) {
  const f = exports["f" + i];
  assertEq(f(0), 0);
  assertEq(f(1), 101);
  assertEq(f(2), 202);
  assertEq(f(3), 103);
  let caught = false;
  try {
    f(5);
  } catch (exn) {
    assertEq(exn.is(exports.e), true);
    assertEq(exn.getArg(exports.e, 0), 5);
    caught = true;
  }
  assertEq(caught, true);
}
