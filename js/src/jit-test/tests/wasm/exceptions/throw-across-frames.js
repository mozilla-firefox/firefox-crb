// Exceptions thrown out of a function are caught in a caller while the frames
// in between hold GC references, also when GC happens during unwinding and
// while profiling. Also a throw_ref caught in the same function.

const { caught, uncaught, sameFrame, e } = wasmEvalText(`(module
  (type $s (struct (field i32)))
  (tag $e (export "e") (param (ref $s)))
  (func $thrower (param i32)
    (throw $e (struct.new $s (local.get 0))))
  (func $middle (param i32) (result i32)
    (local $keep (ref null $s))
    (local.set $keep (struct.new $s (local.get 0)))
    (call $thrower (local.get 0))
    (struct.get $s 0 (local.get $keep)))
  (func (export "caught") (param i32) (result i32)
    (local $keep (ref null $s))
    (local.set $keep (struct.new $s (i32.add (local.get 0) (i32.const 1000))))
    (block $c (result (ref $s))
      (try_table (catch $e $c)
        (drop (call $middle (local.get 0))))
      unreachable)
    (i32.add (struct.get $s 0) (struct.get $s 0 (local.get $keep))))
  (func (export "uncaught") (param i32) (result i32)
    (call $middle (local.get 0)))
  (func (export "sameFrame") (param i32) (result i32)
    (local $x exnref)
    (local.set $x
      (block $o (result exnref)
        (try_table (catch_all_ref $o)
          (throw $e (struct.new $s (local.get 0))))
        unreachable))
    (struct.get $s 0
      (block $c (result (ref $s))
        (try_table (catch $e $c)
          (throw_ref (local.get $x)))
        unreachable)))
)`).exports;

function run(n) {
  for (let i = 0; i < n; i++) {
    assertEq(caught(i), 2 * i + 1000);
    assertEq(sameFrame(i), i);
    let thrown = false;
    try {
      uncaught(i);
    } catch (exn) {
      assertEq(exn.is(e), true);
      thrown = true;
    }
    assertEq(thrown, true);
  }
}

run(100);
if (hasFunction.gczeal) {
  gczeal(2, 1);
  run(10);
  gczeal(0);
}
if (typeof enableGeckoProfiling === "function") {
  enableGeckoProfiling();
  run(100);
  disableGeckoProfiling();
}
