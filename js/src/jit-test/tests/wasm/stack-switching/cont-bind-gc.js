// |jit-test| skip-if: !wasmStackSwitchingEnabled()

// Binding a ref into a suspended continuation must not run a pre-barrier on
// the slot it writes: that slot still holds a stale ref from the last resume.
{
  let { setup, phase2 } = wasmEvalText(`(module
    ;; Original cont: leading externref param, bound in phase 1.
    (type $ft   (func (param externref) (result i32)))
    (type $ct   (cont $ft))
    (type $ft0  (func (result i32)))            ;; after binding the externref
    (type $ct0  (cont $ft0))
    ;; The tag's results become the post-suspend cont's params: (externref i32).
    (tag  $t    (result externref i32))
    (type $ftR  (func (param externref i32) (result i32)))
    (type $ctR  (cont $ftR))
    (type $ftR1 (func (param i32) (result i32)))   ;; after binding the externref
    (type $ctR1 (cont $ftR1))
    (global $k  (mut (ref null $ctR))  (ref.null $ctR))
    (global $k1 (mut (ref null $ctR1)) (ref.null $ctR1))

    ;; Clear the bound externref so only the stale params slot still points to it.
    (func $f (type $ft)
      ref.null extern
      local.set 0
      suspend $t
      drop drop
      i32.const 0
    )
    (elem declare func $f)

    ;; Phase 1: bind obj and resume; $f drops it and suspends. Keep the
    ;; suspended continuation in $k.
    (func (export "setup") (param $obj externref)
      (block $h (result (ref $ctR))
        local.get $obj
        ref.func $f
        cont.new $ct
        cont.bind $ct $ct0
        resume $ct0 (on $t $h)
        unreachable
      )
      global.set $k
    )

    ;; Phase 2: bind a new ref into the slot obj was in.
    (func (export "phase2") (param $obj2 externref)
      local.get $obj2
      global.get $k
      ref.as_non_null
      cont.bind $ctR $ctR1
      global.set $k1
    )
  )`).exports;

  let obj = {};
  // Watching obj tenures it, so gc() poisons it and reading the stale slot
  // crashes.
  addMarkObservers([obj]);
  setup(obj);
  obj = null;
  gc();                // obj is dead; the stale slot now dangles
  gczeal(8);           // YieldBeforeMarking
  startgc(1);          // start incremental marking so pre-barriers are on
  phase2({});          // must not pre-barrier the stale slot
  finishgc();
  gczeal(0);
}
