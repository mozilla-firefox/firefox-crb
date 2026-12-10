// |jit-test| skip-if: !wasmStackSwitchingEnabled()

// Tests for resume_throw. A suspended cont is switched into in throw mode,
// raising at its suspension point so its own catch/catch_all unwind on its
// stack (crossing the base frame back to the resumer if uncaught). An initial
// or null cont has no live handlers, so it raises on the resumer's stack.
// Switch handlers are not yet implemented.

// resume_throw on an initial (never-resumed) cont: exception propagates to
// the enclosing try/catch.
{
  let { run } = wasmEvalText(`(module
    (type $ft (func (result i32)))
    (type $ct (cont $ft))
    (tag $exn (param i32))
    (func $f (type $ft)
      i32.const 42
    )
    (elem declare func $f)
    (func (export "run") (result i32)
      (local (ref null $ct))
      (local.set 0 (cont.new $ct (ref.func $f)))
      try (result i32)
        (resume_throw $ct $exn (i32.const 99) (local.get 0))
        unreachable
      catch $exn
      end
    )
  )`).exports;
  assertEq(run(), 99);
}

// resume_throw on a suspended cont: exception propagates to the caller.
{
  let { init, step1, step2 } = wasmEvalText(`(module
    (type $ft (func (result i32)))
    (type $ct (cont $ft))
    (tag $suspend)
    (tag $exn (param i32))
    (global $k (mut (ref null $ct)) (ref.null $ct))
    (func $f (type $ft)
      (suspend $suspend)
      i32.const 42
    )
    (elem declare func $f)
    (func (export "init")
      (cont.new $ct (ref.func $f))
      global.set $k
    )
    (func (export "step1") (result i32)
      (block (result (ref $ct))
        (global.get $k)
        (resume $ct (on $suspend 0))
        unreachable
      )
      global.set $k
      i32.const 1
    )
    (func (export "step2") (result i32)
      try (result i32)
        (resume_throw $ct $exn (i32.const 77) (global.get $k))
        unreachable
      catch $exn
      end
    )
  )`).exports;
  init();
  assertEq(step1(), 1);
  assertEq(step2(), 77);
}

// resume_throw after cont.bind: cont.bind narrows the cont type, then
// resume_throw cancels the bound cont. Representative of Kotlin's pattern.
{
  let { run } = wasmEvalText(`(module
    (type $ft (func (param anyref anyref) (result i32)))
    (type $ct  (cont $ft))
    (type $ft1 (func (param anyref) (result i32)))
    (type $ct1 (cont $ft1))
    (tag $exn (param i32))
    (func $f (type $ft)
      i32.const 1  ;; never reached via resume_throw
    )
    (elem declare func $f)
    (func (export "run") (result i32)
      (local $c  (ref null $ct))
      (local $c1 (ref null $ct1))
      (local.set $c (cont.new $ct (ref.func $f)))
      ;; bind first anyref param → $ct1 (one anyref remaining)
      (ref.null any)
      (local.get $c)
      (local.set $c1 (cont.bind $ct $ct1))
      try (result i32)
        (resume_throw $ct1 $exn (i32.const 42) (local.get $c1))
        unreachable
      catch $exn
      end
    )
  )`).exports;
  assertEq(run(), 42);
}

// Multiple sequential resume_throws (representative of cancelling many
// coroutines, as in the Kotlin benchmark which has 34 resume_throw sites).
{
  let { run } = wasmEvalText(`(module
    (type $ft (func (result i32)))
    (type $ct (cont $ft))
    (tag $suspend)
    (tag $exn (param i32))
    (func $f (type $ft)
      (suspend $suspend)
      i32.const 0
    )
    (elem declare func $f)
    (func (export "run") (result i32)
      (local $c (ref null $ct))
      (local $sum i32)
      ;; create, suspend, then resume_throw 5 conts, accumulating tag values
      (block (result (ref $ct))
        (cont.new $ct (ref.func $f))
        (resume $ct (on $suspend 0))
        unreachable
      )
      (local.set $c)
      try
        (resume_throw $ct $exn (i32.const 10) (local.get $c))
        unreachable
      catch $exn
        (local.set $sum (i32.add (local.get $sum)))
      end

      (block (result (ref $ct))
        (cont.new $ct (ref.func $f))
        (resume $ct (on $suspend 0))
        unreachable
      )
      (local.set $c)
      try
        (resume_throw $ct $exn (i32.const 20) (local.get $c))
        unreachable
      catch $exn
        (local.set $sum (i32.add (local.get $sum)))
      end

      (block (result (ref $ct))
        (cont.new $ct (ref.func $f))
        (resume $ct (on $suspend 0))
        unreachable
      )
      (local.set $c)
      try
        (resume_throw $ct $exn (i32.const 30) (local.get $c))
        unreachable
      catch $exn
        (local.set $sum (i32.add (local.get $sum)))
      end

      local.get $sum
    )
  )`).exports;
  assertEq(run(), 60);
}

// resume_throw with zero-param tag: exception carries no value.
{
  let { run } = wasmEvalText(`(module
    (type $ft (func (result i32)))
    (type $ct (cont $ft))
    (tag $exn)
    (func $f (type $ft)
      i32.const 42
    )
    (elem declare func $f)
    (func (export "run") (result i32)
      (local (ref null $ct))
      (local.set 0 (cont.new $ct (ref.func $f)))
      try (result i32)
        (resume_throw $ct $exn (local.get 0))
        unreachable
      catch $exn
        i32.const 55
      end
    )
  )`).exports;
  assertEq(run(), 55);
}


// resume_throw of a suspended cont with a param bound by cont.bind: the bound
// param in the suspender's results area is dropped and the exception is caught
// by the cont's own handler.
{
  let { run } = wasmEvalText(`(module
    (type $ft (func (result i32)))
    (type $ct (cont $ft))
    (type $ftR (func (param i32 i32) (result i32)))
    (type $ctR (cont $ftR))
    (type $ftR1 (func (param i32) (result i32)))
    (type $ctR1 (cont $ftR1))
    (tag $t (result i32 i32))
    (tag $e (param i32))
    (func $f (result i32)
      (block $h (result i32)
        (try_table (catch $e $h)
          suspend $t
          i32.add
          return)
        unreachable)
      i32.const 100
      i32.add)
    (elem declare func $f)
    (func (export "run") (result i32)
      (local $k (ref null $ctR))
      (block $on (result (ref $ctR))
        (resume $ct (on $t $on) (cont.new $ct (ref.func $f)))
        return)
      local.set $k
      (resume_throw $ctR1 $e (i32.const 5)
        (cont.bind $ctR $ctR1 (i32.const 7) (local.get $k)))
    )
  )`).exports;
  assertEq(run(), 105);
}
