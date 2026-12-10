// |jit-test| skip-if: !wasmStackSwitchingEnabled() || !wasmDebuggingEnabled(); --setpref=wasm_lazy_tiering=false; --setpref=wasm_stack_switching

// resume_throw caught on an outer stack of a suspended chain: the Debugger.Frame
// of a debuggee frame on the freed inner stack must be terminated.
var g = newGlobal({sameCompartmentAs: this});
var dg = newGlobal({newCompartment: true});
dg.parent = g;
dg.eval(`
  var dbg = new Debugger(parent);
  var saved = []; var pops = 0;
  dbg.onEnterFrame = function(f) {
    if (f.type == "wasmcall") {
      saved.push(f); f.onPop = function() { pops++; };
    }
  };
`);
var B1 = wasmEvalText(`(module
  (tag $s (export "s"))
  (tag $e (export "e") (param i32))
  (func (export "sus") (result i32) (suspend $s) (i32.const 7)))`).exports;
g.B1 = B1; g.wasmEvalText = (t, i) => new g.WebAssembly.Instance(new g.WebAssembly.Module(wasmTextToBinary(t)), i);
var A = g.eval(`wasmEvalText(\`(module
  (import "" "sus" (func $sus (result i32)))
  (func (export "f") (result i32)
    (local i32 i64 f64)
    (i32.add (call $sus) (i32.const 100))))\`, {"": {sus: B1.sus}}).exports;`);
var B2 = wasmEvalText(`(module
  (type $ft (func (result i32)))
  (type $ct (cont $ft))
  (import "" "s" (tag $s))
  (import "" "e" (tag $e (param i32)))
  (import "" "f" (func $f (result i32)))
  (func $c2 (result i32) (call $f))
  (func $c1 (result i32)
    (block $h (result i32)
      (try_table (catch $e $h) (return (resume $ct (cont.new $ct (ref.func $c2))))) (unreachable))
    (i32.add (i32.const 1000)))
  (elem declare func $c1 $c2)
  (global $k (mut (ref null $ct)) (ref.null $ct))
  (func (export "mk")
    (block $on (result (ref $ct))
      (resume $ct (on $s $on) (cont.new $ct (ref.func $c1)))
      drop (return))
    (global.set $k))
  (func (export "thr") (param i32) (result i32)
    (resume_throw $ct $e (local.get 0) (global.get $k)))
)`, {"": {s: B1.s, e: B1.e, f: A.f}}).exports;
B2.mk();
assertEq(B2.thr(5), 1005);
gc(); gc(undefined, "shrinking");
assertEq(dg.eval("saved[0].onStack"), false);
for (let p of ["type", "offset", "older", "callee", "environment", "script"]) {
  try {
    dg.eval("saved[0]." + p);
  } catch (e) {}
}
// Allocate other stacks so the freed one gets reused.
for (let i = 0; i < 20; i++) { B2.mk(); try { B2.thr(i); } catch (e) {} }
assertEq(dg.eval("new Set(saved).size"), dg.eval("saved.length"));
gc();

