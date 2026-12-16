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
