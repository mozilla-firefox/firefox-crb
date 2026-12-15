// |jit-test| skip-if: !wasmStackSwitchingEnabled()

// GC interaction tests for resume_throw:
//  - the exception payload is built with a ref store + post-write barrier
//    (same path as `throw`), exercised here under forced collections;
//  - a suspended cont holding live GC references must stay traced across the
//    throw, whether it unwinds on its own stack or is freed unstarted.

// A ref-typed exception payload survives collections between its allocation
// and the catch that reads it back.
{
  let { run } = wasmEvalText(`(module
    (type $s (struct (field i32)))
    (type $ft (func (result i32)))
    (type $ct (cont $ft))
    (tag $exn (param (ref $s)))
    (func $f (type $ft) (i32.const 0))
    (elem declare func $f)
    (func (export "run") (param $v i32) (result i32)
      (local $k (ref null $ct))
      (local.set $k (cont.new $ct (ref.func $f)))
      try (result i32)
        (resume_throw $ct $exn (struct.new $s (local.get $v)) (local.get $k))
        unreachable
      catch $exn
        (struct.get $s 0)
      end
    )
  )`).exports;

  // gczeal(2, 1): collect on every allocation, maximally stressing the
  // nursery-ref-into-tenured-exception post-barrier.
  gczeal(2, 1);
  for (let i = 0; i < 50; i++) {
    assertEq(run(i), i);
  }
  gczeal(0);
}

// A suspended cont holds a struct reference in a local across the suspend.
// It is collected (compacting) while suspended, then cancelled with
// resume_throw, which frees the still-referencing stack.
{
  let { init, step, cancel } = wasmEvalText(`(module
    (type $s (struct (field i32)))
    (type $ft (func (result i32)))
    (type $ct (cont $ft))
    (tag $suspend)
    (tag $exn (param i32))
    (global $k (mut (ref null $ct)) (ref.null $ct))
    (func $f (type $ft)
      (local $r (ref $s))
      (local.set $r (struct.new $s (i32.const 7)))
      (suspend $suspend)
      ;; would resume here and read $r; we cancel instead.
      (struct.get $s 0 (local.get $r))
    )
    (elem declare func $f)
    (func (export "init")
      (cont.new $ct (ref.func $f))
      global.set $k)
    (func (export "step")
      (block (result (ref $ct))
        (global.get $k)
        (resume $ct (on $suspend 0))
        unreachable)
      global.set $k)
    (func (export "cancel") (result i32)
      try (result i32)
        (resume_throw $ct $exn (i32.const 88) (global.get $k))
        unreachable
      catch $exn
      end)
  )`).exports;

  init();
  step();           // $f now suspended, holding $r
  gc();             // trace the suspended cont (and $r) through ContObject::trace
  assertEq(cancel(), 88);
}

// Many suspended conts, each holding a distinct GC reference, all cancelled
// with resume_throw under a compacting collection.
{
  gczeal(14, 1);    // compacting GC
  let { make, suspendAll, cancelAll } = wasmEvalText(`(module
    (type $s (struct (field i32)))
    (type $ft (func (result i32)))
    (type $ct (cont $ft))
    (tag $suspend)
    (tag $exn (param i32))
    (global $a (mut (ref null $ct)) (ref.null $ct))
    (global $b (mut (ref null $ct)) (ref.null $ct))
    (global $c (mut (ref null $ct)) (ref.null $ct))
    (func $f (type $ft)
      (local $r (ref $s))
      (local.set $r (struct.new $s (i32.const 9)))
      (suspend $suspend)
      (struct.get $s 0 (local.get $r)))
    (elem declare func $f)
    (func (export "make")
      (global.set $a (cont.new $ct (ref.func $f)))
      (global.set $b (cont.new $ct (ref.func $f)))
      (global.set $c (cont.new $ct (ref.func $f))))
    (func (export "suspendAll")
      (block (result (ref $ct)) (global.get $a) (resume $ct (on $suspend 0)) unreachable)
      global.set $a
      (block (result (ref $ct)) (global.get $b) (resume $ct (on $suspend 0)) unreachable)
      global.set $b
      (block (result (ref $ct)) (global.get $c) (resume $ct (on $suspend 0)) unreachable)
      global.set $c)
    (func $cancelOne (param $k (ref null $ct)) (result i32)
      try (result i32)
        (resume_throw $ct $exn (i32.const 1) (local.get $k))
        unreachable
      catch $exn
      end)
    (func (export "cancelAll") (result i32)
      (i32.add
        (i32.add (call $cancelOne (global.get $a)) (call $cancelOne (global.get $b)))
        (call $cancelOne (global.get $c))))
  )`).exports;

  make();
  suspendAll();
  gc();
  assertEq(cancelAll(), 3);
  gczeal(0);
}
