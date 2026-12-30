// |jit-test| -P wasm_custom_descriptors; skip-if: !wasmCustomDescriptorsEnabled()
// A Debugger that replaces the result of a self-hosted wrapper factory must not
// break configureAll.

load(libdir + "asserts.js");

let g = newGlobal({ newCompartment: true });
g.debuggee = this;
g.eval(`
  var dbg = new Debugger();
  var gw = dbg.addDebuggee(debuggee);
  var replacement;
  var hits = 0;
  dbg.onNativeCall = callee => {
    if (callee.name.startsWith("MakeConfigured")) {
      hits++;
      return { return: gw.makeDebuggeeValue(replacement) };
    }
  };
`);

let replacements = [
  () => 1,
  () => "a",
  () => null,
  () => ({}),
  () => Math.max,
  () => function () {},
  () => Array.prototype[Symbol.iterator],
  () => Array,
];

for (let replacement of replacements) {
  g.replacement = replacement();
  g.hits = 0;
  let proto = {};
  let constructors = {};
  wasmEvalText(`(module
    (import "env" "p" (global $p (ref extern)))
    (import "env" "constructors" (global $c externref))
    (type $prototypes (array (mut externref)))
    (type $functions (array (mut funcref)))
    (type $data (array (mut i8)))
    (import "wasm:js/prototypes" "configureAll"
      (func $configureAll (param (ref null $prototypes))
                          (param (ref null $functions))
                          (param (ref null $data))
                          (param externref)))
    (func $f (result i32) (i32.const 1))
    (elem declare func $f)
    (data $d "\\01\\7f\\01\\01A\\00\\01\\00\\01m")
    (func $start
      (call $configureAll
        (array.new_fixed $prototypes 1 (global.get $p))
        (array.new_fixed $functions 2 (ref.func $f) (ref.func $f))
        (array.new_data $data $d (i32.const 0) (i32.const 10))
        (global.get $c)))
    (start $start))`,
    { env: { p: proto, constructors } }, { builtins: ["js/prototypes"] });
  assertEq(g.hits, 2);
  assertEq(constructors.A(), 1);
  assertEq(proto.m(), 1);
  assertEq(Object.getPrototypeOf(new constructors.A()), proto);
  assertEq(Array.prototype[Symbol.iterator].name, "values");
  assertThrowsInstanceOf(() => new Array.prototype.values(), TypeError);
}
