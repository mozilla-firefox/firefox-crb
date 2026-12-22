// |jit-test| --setpref=wasm_stack_switching_nursery; skip-if: !wasmStackSwitchingEnabled() || !hasFunction.gczeal

// An object referenced only from the suspended stack of a continuation that
// was allocated in the nursery between the GC's prepare slice and root marking
// must stay alive.

const { setup, resume } = wasmEvalText(`(module
  (type $ft (func (param externref) (result externref)))
  (type $ct (cont $ft))
  (type $ftR (func (result externref)))
  (type $ctR (cont $ftR))
  (tag $t)
  (global $k (mut (ref null $ctR)) (ref.null $ctR))
  (func $f (type $ft) (suspend $t) (local.get 0))
  (elem declare func $f)
  (func (export "setup") (param externref)
    (block $h (result (ref $ctR))
      (resume $ct (on $t $h) (local.get 0) (cont.new $ct (ref.func $f)))
      drop
      return)
    global.set $k)
  (func (export "resume") (result externref)
    (resume $ctR (global.get $k)))
)`).exports;

function step(i) {
  gczeal(0);
  let x = { tag: i };
  minorgc();
  gczeal(6);  // YieldBeforeRootMarking
  startgc(1);
  assertEq(gcstate(), "Prepare");
  setup(x);
  // A stack local, so there is no pre-barrier.
  x = null;
}

for (let i = 0; i < 20; i++) {
  step(i);
  finishgc();
  gczeal(0);
  gc();
  assertEq(resume().tag, i);
}
