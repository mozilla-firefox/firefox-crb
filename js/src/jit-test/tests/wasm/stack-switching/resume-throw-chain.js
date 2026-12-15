// |jit-test| skip-if: !wasmStackSwitchingEnabled()

// resume_throw caught on the outer stack of a three-stack suspended chain.
let { run } = wasmEvalText(`(module
  (type $ft (func (result i32)))
  (type $ct (cont $ft))
  (tag $s)
  (tag $e (param i32))
  (import "" "gc" (func $gc))
  (func $c3 (result i32) (suspend $s) (i32.const 1))
  (func $c2 (result i32) (resume $ct (cont.new $ct (ref.func $c3))))
  (func $c1 (result i32)
    (block $h (result i32)
      (try_table (catch $e $h)
        (drop (resume $ct (cont.new $ct (ref.func $c2)))))
      (return (i32.const -1)))
    (call $gc)
    (i32.add (i32.const 1000)))
  (elem declare func $c1 $c2 $c3)
  (func (export "run") (param i32) (result i32) (local $k (ref null $ct))
    (block $on (result (ref $ct))
      (resume $ct (on $s $on) (cont.new $ct (ref.func $c1)))
      unreachable)
    local.set $k
    (resume_throw $ct $e (local.get 0) (local.get $k)))
)`, {"": {gc() { if (Math.random() < 0.1) gc(); else minorgc(); }}}).exports;
for (let i = 0; i < 3000; i++) {
  assertEq(run(i), 1000 + i);
}
