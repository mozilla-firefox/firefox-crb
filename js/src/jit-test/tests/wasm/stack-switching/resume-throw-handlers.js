// |jit-test| skip-if: !wasmStackSwitchingEnabled()

// resume_throw caught inside the cont, re-suspending to an on handler, nested
// conts, resume_throw_ref, and null or running conts.

function check(name, f, expect) {
  let r;
  try {
    r = f();
  } catch (e) {
    r = "THROW:" + e;
  }
  assertEq(r, expect, name);
}

// 1. legacy try around suspend inside cont; cont catches, then re-suspends to
// resume_throw's on-handler, resumer resumes normally to completion.
{
  let { run } = wasmEvalText(`(module
    (type $ft (func (result i32)))
    (type $ct (cont $ft))
    (tag $s (result i32))
    (tag $s2 (param i32) (result i32))
    (tag $e (param i32))
    (type $ft2 (func (param i32) (result i32)))
    (type $ct2 (cont $ft2))
    (func $f (result i32) (local $x i32)
      try (result i32)
        (suspend $s)
      catch $e
        local.set $x
        (suspend $s2 (i32.add (local.get $x) (i32.const 1)))
        (i32.mul (i32.const 1000))
      end)
    (elem declare func $f)
    (func (export "run") (result i32) (local $k (ref null $ct2)) (local $v i32)
      (block $on (result (ref $ct2))
        (resume $ct (on $s $on) (cont.new $ct (ref.func $f)))
        unreachable)
      local.set $k
      (block $on2 (result i32 (ref $ct2))
        (resume_throw $ct2 $e (on $s2 $on2) (i32.const 5) (local.get $k))
        unreachable)
      local.set $k
      local.set $v
      ;; v == 6; resume with 7 -> returns 7000
      (resume $ct2 (i32.add (local.get $v) (i32.const 1)) (local.get $k))
    )
  )`).exports;
  check("resuspend-after-catch", run, 7000);
}

// 2. exception raised in g's suspend propagates to f's try around call g.
{
  let { run } = wasmEvalText(`(module
    (type $ft (func (result i32)))
    (type $ct (cont $ft))
    (tag $s)
    (tag $e (param i32))
    (func $g (result i32) (suspend $s) (i32.const 1))
    (func $f (result i32)
      try (result i32)
        (call $g)
      catch $e
        (i32.const 100) (i32.add)
      end)
    (elem declare func $f)
    (func (export "run") (result i32) (local $k (ref null $ct))
      (block $on (result (ref $ct))
        (resume $ct (on $s $on) (cont.new $ct (ref.func $f)))
        unreachable)
      local.set $k
      (resume_throw $ct $e (i32.const 5) (local.get $k)))
  )`).exports;
  check("frames-above", run, 105);
}

// 3. nested conts: outer C1 resumes C2 inside a try. C2 suspends to main.
// resume_throw raises in C2 (uncaught), crosses C2's base into C1's catch.
{
  let { run } = wasmEvalText(`(module
    (type $ft (func (result i32)))
    (type $ct (cont $ft))
    (tag $s)
    (tag $e (param i32))
    (func $inner (result i32) (suspend $s) (i32.const 1))
    (func $outer (result i32)
      try (result i32)
        (resume $ct (cont.new $ct (ref.func $inner)))
      catch $e
        (i32.const 200) (i32.add)
      end)
    (elem declare func $inner $outer)
    (func (export "run") (result i32) (local $k (ref null $ct))
      (block $on (result (ref $ct))
        (resume $ct (on $s $on) (cont.new $ct (ref.func $outer)))
        unreachable)
      local.set $k
      (resume_throw $ct $e (i32.const 5) (local.get $k)))
  )`).exports;
  check("nested", run, 205);
}

// 4. uncaught: propagates out of resume_throw to JS; cont consumed after.
{
  let { run, again } = wasmEvalText(`(module
    (type $ft (func (result i32)))
    (type $ct (cont $ft))
    (tag $s)
    (tag $e (export "e") (param i32))
    (global $k (mut (ref null $ct)) (ref.null $ct))
    (func $f (result i32) (suspend $s) (i32.const 1))
    (elem declare func $f)
    (func (export "run") (result i32)
      (block $on (result (ref $ct))
        (resume $ct (on $s $on) (cont.new $ct (ref.func $f)))
        unreachable)
      global.set $k
      (resume_throw $ct $e (i32.const 5) (global.get $k)))
    (func (export "again") (result i32)
      (resume $ct (global.get $k)))
  )`).exports;
  check("uncaught", () => { try { run(); return "noexn"; } catch (e) { return e instanceof WebAssembly.Exception ? "wasmexn" : String(e); } }, "wasmexn");
  check("consumed-after", () => { try { again(); return "no"; } catch (e) { return e instanceof WebAssembly.RuntimeError ? "rt" : String(e); } }, "rt");
}

// 5. try_table catch_ref + throw_ref of the same exn after catching.
{
  let { run } = wasmEvalText(`(module
    (type $ft (func (result i32)))
    (type $ct (cont $ft))
    (tag $s)
    (tag $e (param i32))
    (func $f (result i32)
      (block $h (result i32 exnref)
        (try_table (catch_ref $e $h)
          (suspend $s))
        (return (i32.const -1)))
      throw_ref)
    (elem declare func $f)
    (func (export "run") (result i32) (local $k (ref null $ct))
      (block $on (result (ref $ct))
        (resume $ct (on $s $on) (cont.new $ct (ref.func $f)))
        unreachable)
      local.set $k
      (block $h (result i32)
        (try_table (catch $e $h)
          (drop (resume_throw $ct $e (i32.const 9) (local.get $k))))
        (i32.const -2)))
  )`).exports;
  check("catch_ref-rethrow", run, 9);
}

// 6. resume_throw_ref with exnref of wrapped JS value, caught with catch_all_ref
// in the cont and rethrown to JS: JS should see original value.
{
  let sentinel = {tag: "js"};
  let { run } = wasmEvalText(`(module
    (import "" "thrower" (func $thrower))
    (type $ft (func (result i32)))
    (type $ct (cont $ft))
    (tag $s)
    (func $f (result i32)
      (block $h (result exnref)
        (try_table (catch_all_ref $h)
          (suspend $s))
        (return (i32.const -1)))
      throw_ref)
    (elem declare func $f)
    (func (export "run") (result i32) (local $k (ref null $ct)) (local $x exnref)
      (block $on (result (ref $ct))
        (resume $ct (on $s $on) (cont.new $ct (ref.func $f)))
        unreachable)
      local.set $k
      (block $h (result exnref)
        (try_table (catch_all_ref $h) (call $thrower))
        unreachable)
      local.set $x
      (resume_throw_ref $ct (local.get $x) (local.get $k)))
  )`, {"": {thrower: () => { throw sentinel; }}}).exports;
  check("wrapped-js", () => { try { run(); return "no"; } catch (e) { return e === sentinel ? "same" : "other:" + e; } }, "same");
}

// 7. resume_throw_ref null exnref traps, cont not consumed.
{
  let { run, after } = wasmEvalText(`(module
    (type $ft (func (result i32)))
    (type $ct (cont $ft))
    (tag $s)
    (global $k (mut (ref null $ct)) (ref.null $ct))
    (func $f (result i32) (suspend $s) (i32.const 3))
    (elem declare func $f)
    (func (export "run") (result i32)
      (block $on (result (ref $ct))
        (resume $ct (on $s $on) (cont.new $ct (ref.func $f)))
        unreachable)
      global.set $k
      (resume_throw_ref $ct (ref.null exn) (global.get $k)))
    (func (export "after") (result i32) (resume $ct (global.get $k)))
  )`).exports;
  check("null-exnref", () => { try { run(); return "no"; } catch (e) { return e instanceof WebAssembly.RuntimeError ? "rt" : String(e); } }, "rt");
  check("null-exnref-after", after, 3);
}

// 8. resume_throw on null cont / consumed cont / running self.
{
  let { nullc, self } = wasmEvalText(`(module
    (type $ft (func (result i32)))
    (type $ct (cont $ft))
    (tag $e (param i32))
    (global $k (mut (ref null $ct)) (ref.null $ct))
    (func $f (result i32)
      (resume_throw $ct $e (i32.const 1) (global.get $k)))
    (elem declare func $f)
    (func (export "nullc") (result i32)
      try (result i32)
        (resume_throw $ct $e (i32.const 1) (ref.null $ct))
      catch_all (i32.const -5) end)
    (func (export "self") (result i32)
      (global.set $k (cont.new $ct (ref.func $f)))
      (resume $ct (global.get $k)))
  )`).exports;
  check("null-cont", () => { try { return nullc(); } catch (e) { return e instanceof WebAssembly.RuntimeError ? "rt" : String(e); } }, "rt");
  check("self-cont", () => { try { return self(); } catch (e) { return e instanceof WebAssembly.RuntimeError ? "rt" : String(e); } }, "rt");
}
