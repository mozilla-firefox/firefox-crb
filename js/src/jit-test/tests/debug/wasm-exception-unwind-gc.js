// |jit-test| skip-if: !wasmDebuggingEnabled()

// A GC while a wasm exception unwinds through wasm frames holding GC
// references.

var g = newGlobal({ newCompartment: true });
var dbg = new Debugger(g);
let unwinds = 0;
dbg.onExceptionUnwind = (frame) => {
  if (frame.type === "wasmcall") {
    unwinds++;
    gc();
  }
};
g.eval(`var { f } = new WebAssembly.Instance(new WebAssembly.Module(wasmTextToBinary(\`(module
  (type $s (struct (field i32)))
  (tag $e (param i32))
  (func $thrower (param i32)
    (local $k (ref null $s))
    (local.set $k (struct.new $s (local.get 0)))
    (throw $e (local.get 0)))
  (func (export "f") (param i32) (result i32)
    (local $k (ref null $s))
    (local.set $k (struct.new $s (local.get 0)))
    (block $c (result i32)
      (try_table (catch $e $c)
        (call $thrower (local.get 0)))
      unreachable)
    (i32.add (struct.get $s 0 (local.get $k)))))\`))).exports;`);
for (let i = 0; i < 50; i++) {
  assertEq(g.f(i), 2 * i);
}
assertEq(unwinds > 0, true);
