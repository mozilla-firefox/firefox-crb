// |jit-test| skip-if: !wasmStackSwitchingEnabled()

// Tests for `suspend` executed inside a try block, and for resume_throw
// raising the exception at the suspension point so the continuation's own
// catch/finally handlers run on its stack.

// 1. Normal control flow: f suspends while inside a try, is resumed, and
//    finishes the try body normally. The catch must NOT run.
{
  let { init, step } = wasmEvalText(`(module
    (type $ft (func (result i32)))
    (type $ct (cont $ft))
    (tag $suspend)
    (tag $exn (param i32))
    (global $k (mut (ref null $ct)) (ref.null $ct))
    (func $f (type $ft)
      try (result i32)
        (suspend $suspend)
        i32.const 42
      catch $exn
        drop
        i32.const -1
      end
    )
    (elem declare func $f)
    (func (export "init")
      (cont.new $ct (ref.func $f)) (global.set $k))
    (func (export "step") (result i32)
      (block $on (result (ref $ct))
        (global.get $k)
        (resume $ct (on $suspend $on))
        return)
      (global.set $k)
      (block $on2 (result (ref $ct))
        (global.get $k)
        (resume $ct (on $suspend $on2))
        return)
      unreachable)
  )`).exports;
  init();
  assertEq(step(), 42);
}

// 2. resume_throw into a cont suspended inside a try: the exception is raised
//    at the suspension point and caught by the cont's OWN catch, on the cont's
//    stack. The cont then continues normally and resume_throw returns.
{
  let { init, step1, cancel, caught } = wasmEvalText(`(module
    (type $ft (func))
    (type $ct (cont $ft))
    (tag $suspend)
    (tag $exn)
    (global $caught (mut i32) (i32.const 0))
    (global $k (mut (ref null $ct)) (ref.null $ct))
    (func $f (type $ft)
      try
        (suspend $suspend)
      catch $exn
        (global.set $caught (i32.const 1))
      end
    )
    (elem declare func $f)
    (func (export "init")
      (cont.new $ct (ref.func $f)) (global.set $k))
    (func (export "step1")
      (block $on (result (ref $ct))
        (global.get $k)
        (resume $ct (on $suspend $on))
        return)
      (global.set $k))
    (func (export "cancel")
      (resume_throw $ct $exn (global.get $k)))
    (func (export "caught") (result i32) (global.get $caught))
  )`).exports;
  init();
  step1();
  cancel();            // cont catches it on its own stack and continues
  assertEq(caught(), 1);
}

// 3. resume_throw into a cont suspended inside a try whose handler is a
//    catch_all that cleans up and rethrows (how `finally` is lowered): the
//    cleanup MUST run on the cont's stack, then the exception propagates out
//    of the cont to the resumer's enclosing try.
{
  let { init, step1, cancel, ran } = wasmEvalText(`(module
    (type $ft (func))
    (type $ct (cont $ft))
    (tag $suspend)
    (tag $exn)
    (global $ran (mut i32) (i32.const 0))
    (global $k (mut (ref null $ct)) (ref.null $ct))
    (func $f (type $ft)
      try
        (suspend $suspend)
      catch_all
        (global.set $ran (i32.const 1))
        rethrow 0
      end
    )
    (elem declare func $f)
    (func (export "init")
      (cont.new $ct (ref.func $f)) (global.set $k))
    (func (export "step1")
      (block $on (result (ref $ct))
        (global.get $k)
        (resume $ct (on $suspend $on))
        return)
      (global.set $k))
    (func (export "cancel") (result i32)
      try (result i32)
        (resume_throw $ct $exn (global.get $k))
        unreachable
      catch $exn
        i32.const 7
      end)
    (func (export "ran") (result i32) (global.get $ran))
  )`).exports;
  init();
  step1();
  assertEq(cancel(), 7);   // exception propagated out to resumer's catch
  assertEq(ran(), 1);      // the cont's finally (catch_all) ran
}
