// |jit-test| test-also=--wasm-compiler=baseline --setpref=wasm_stack_switching; skip-if: !wasmStackSwitchingEnabled()

// What the baseline compiler supports of stack switching so far. The
// directives above run this in the optimizing tier as usual, and again in the
// baseline tier.

// cont.new produces a live reference.
{
  let { make, isNull } = wasmEvalText(`(module
    (type $ft (func))
    (type $ct (cont $ft))
    (global $g (mut (ref null $ct)) (ref.null $ct))
    (elem declare func $f)
    (func $f (type $ft))
    (func (export "make")
      ref.func $f
      cont.new $ct
      global.set $g
    )
    (func (export "isNull") (result i32)
      global.get $g
      ref.is_null
    )
  )`).exports;

  assertEq(isNull(), 1);
  make();
  assertEq(isNull(), 0);
  gc();
  assertEq(isNull(), 0);
}

// cont.new on a null function reference traps.
{
  let { make } = wasmEvalText(`(module
    (type $ft (func))
    (type $ct (cont $ft))
    (func (export "make") (param (ref null $ft))
      local.get 0
      cont.new $ct
      drop
    )
  )`).exports;

  assertErrorMessage(() => make(null), WebAssembly.RuntimeError, /./);
}

// A continuation that runs to completion.
{
  let { run, get } = wasmEvalText(`(module
    (type $ft (func))
    (type $ct (cont $ft))
    (global $counter (mut i32) (i32.const 0))
    (elem declare func $f)
    (func $f (type $ft)
      global.get $counter
      i32.const 1
      i32.add
      global.set $counter
    )
    (func (export "run")
      ref.func $f
      cont.new $ct
      resume $ct
    )
    (func (export "get") (result i32)
      global.get $counter
    )
  )`).exports;

  run();
  assertEq(get(), 1);
  run();
  assertEq(get(), 2);
}

// A continuation that suspends to a handler and is then resumed to
// completion.
{
  let { run } = wasmEvalText(`(module
    (type $ft (func))
    (type $ct (cont $ft))
    (tag $t)
    (global $log (mut i32) (i32.const 0))
    (elem declare func $f)
    (func $f (type $ft)
      global.get $log
      i32.const 1
      i32.add
      global.set $log
      suspend $t
      global.get $log
      i32.const 10
      i32.add
      global.set $log
    )
    (func (export "run") (result i32)
      (local $k (ref null $ct))
      (block $on1 (result (ref $ct))
        ref.func $f
        cont.new $ct
        resume $ct (on $t $on1)
        unreachable
      )
      local.set $k
      (block $on2 (result (ref $ct))
        local.get $k
        ref.as_non_null
        resume $ct (on $t $on2)
        global.get $log
        return
      )
      unreachable
    )
  )`).exports;

  assertEq(run(), 11);
}

// Continuation params, and a single continuation result, of each kind.
{
  function roundTrip(type, body, value) {
    let { run } = wasmEvalText(`(module
      (type $ft (func (param ${type}) (result ${type})))
      (type $ct (cont $ft))
      (elem declare func $f)
      (func $f (type $ft)
        ${body}
      )
      (func (export "run") (param ${type}) (result ${type})
        local.get 0
        ref.func $f
        cont.new $ct
        resume $ct
      )
    )`).exports;
    return run(value);
  }

  assertEq(roundTrip("i32", "local.get 0 i32.const 1 i32.add", 41), 42);
  assertEq(roundTrip("i64", "local.get 0 i64.const 1 i64.add", 41n), 42n);
  assertEq(roundTrip("f64", "local.get 0 f64.const 0.5 f64.add", 1.5), 2.0);
  let obj = { tag: "o" };
  assertEq(roundTrip("externref", "local.get 0", obj), obj);
}

// Tag params reach the handler, and tag results reach the suspend.
{
  let { run, getG } = wasmEvalText(`(module
    (type $ft (func (param i32)))
    (type $ct (cont $ft))
    (tag $t (param i32 externref) (result i32))
    (global $g (mut i32) (i32.const 0))
    (elem declare func $f)
    (func $f (type $ft)
      local.get 0
      ref.null extern
      suspend $t
      global.set $g
    )
    (func (export "run") (param $init i32) (param $reply i32) (result i32)
      (local $seen i32)
      (local $k (ref null $ct))
      (block $on_t (result i32 externref (ref $ct))
        local.get $init
        ref.func $f
        cont.new $ct
        resume $ct (on $t $on_t)
        unreachable
      )
      local.set $k
      drop
      local.set $seen
      local.get $reply
      local.get $k
      ref.as_non_null
      resume $ct
      local.get $seen
    )
    (func (export "getG") (result i32)
      global.get $g
    )
  )`).exports;

  assertEq(run(7, 99), 7);
  assertEq(getG(), 99);
}

// A reference param survives a GC while the continuation is suspended. The
// suspended continuation takes no params, so it needs a cont type of its own.
{
  let obj = { n: 3 };
  let { run } = wasmEvalText(`(module
    (import "js" "gc" (func $gc))
    (type $ft (func (param externref) (result externref)))
    (type $ct (cont $ft))
    (type $ftSuspended (func (result externref)))
    (type $ctSuspended (cont $ftSuspended))
    (tag $t)
    (elem declare func $f)
    (func $f (type $ft)
      suspend $t
      local.get 0
    )
    (func (export "run") (param externref) (result externref)
      (local $k (ref null $ctSuspended))
      (block $on_t (result (ref $ctSuspended))
        local.get 0
        ref.func $f
        cont.new $ct
        resume $ct (on $t $on_t)
        unreachable
      )
      local.set $k
      call $gc
      local.get $k
      ref.as_non_null
      resume $ctSuspended
    )
  )`, { js: { gc: () => { gc(); gc(); } } }).exports;

  assertEq(run(obj), obj);
}

// Several continuation results, which arrive in the area in declaration order
// and have to be turned around for the value stack.
{
  let { run } = wasmEvalText(`(module
    (type $ft (func (result i32 i32 i32)))
    (type $ct (cont $ft))
    (elem declare func $f)
    (func $f (type $ft)
      i32.const 0x11111111
      i32.const 0x22222222
      i32.const 0x33333333
    )
    (func (export "run") (result i32 i32 i32)
      ref.func $f
      cont.new $ct
      resume $ct
    )
  )`).exports;

  assertEq(run().join(), [0x11111111 | 0, 0x22222222 | 0, 0x33333333 | 0].join());
}

{
  let { run } = wasmEvalText(`(module
    (type $ft (func (param externref externref) (result externref externref)))
    (type $ct (cont $ft))
    (elem declare func $f)
    (func $f (type $ft)
      local.get 0
      local.get 1
    )
    (func (export "run") (param externref externref)
      (result externref externref)
      local.get 0
      local.get 1
      ref.func $f
      cont.new $ct
      resume $ct
    )
  )`).exports;

  let objA = { tag: "A" };
  let objB = { tag: "B" };
  let [a, b] = run(objA, objB);
  assertEq(a, objA);
  assertEq(b, objB);
}

{
  let { run } = wasmEvalText(`(module
    (type $ft (func (param i32 i64 f64) (result i32 i64 f64)))
    (type $ct (cont $ft))
    (elem declare func $f)
    (func $f (type $ft)
      local.get 0
      local.get 1
      local.get 2
    )
    (func (export "run") (param i32 i64 f64) (result i32 i64 f64)
      local.get 0
      local.get 1
      local.get 2
      ref.func $f
      cont.new $ct
      resume $ct
    )
  )`).exports;

  let [i, l, d] = run(7, 8n, 9.5);
  assertEq(i, 7);
  assertEq(l, 8n);
  assertEq(d, 9.5);
}

// Several tag results, which come back the same way on the suspend side.
{
  let { run, getG } = wasmEvalText(`(module
    (type $ft (func (param i32 i64)))
    (type $ct (cont $ft))
    (tag $t (result i32 i64))
    (global $a (mut i32) (i32.const 0))
    (global $b (mut i64) (i64.const 0))
    (elem declare func $f)
    (func $f (type $ft)
      local.get 1
      global.set $b
      local.get 0
      global.set $a
      suspend $t
      global.set $b
      global.set $a
    )
    (func (export "run") (param $x i32) (param $y i64)
      (local $k (ref null $ct))
      (block $on_t (result (ref $ct))
        local.get $x
        local.get $y
        ref.func $f
        cont.new $ct
        resume $ct (on $t $on_t)
        return
      )
      local.set $k
      i32.const 5
      i64.const 6
      local.get $k
      ref.as_non_null
      resume $ct
    )
    (func (export "getG") (result i32 i64)
      global.get $a
      global.get $b
    )
  )`).exports;

  run(1, 2n);
  assertEq(getG().join(), [5, 6n].join());
}
