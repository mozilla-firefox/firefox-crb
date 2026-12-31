// Imports of the form Function.prototype.call.bind(target), called often enough
// to be compiled.

load(libdir + "asserts.js");

const bind = f => Function.prototype.call.bind(f);

function make(type, imported, args) {
  return wasmEvalText(`(module
    (import "m" "f" (func $f ${type}))
    (export "reexport" (func $f))
    (table funcref (elem $f))
    (func (export "run") ${type} ${args} call $f)
    (func (export "indirect") ${type} ${args}
      i32.const 0
      call_indirect ${type})
  )`, { m: { f: imported } }).exports;
}

const two = "(param externref i32) (result externref)";
const getArgs = "local.get 0 local.get 1";

// The receiver and arguments arrive as with a call of the bound function.
for (let target of [
  function (x) { return [this, x, arguments.length]; },
  function (x) { "use strict"; return [this, x, arguments.length]; },
  function (x, y, z) { "use strict"; return [this, x, arguments.length, y, z]; },
  function () { "use strict"; return [this, arguments[0], arguments.length]; },
]) {
  let bound = bind(target);
  let { run, indirect, reexport } = make(two, bound, getArgs);
  for (let receiver of [null, undefined, 3, "s", {}]) {
    let expected = bound(receiver, 7);
    for (let i = 0; i < 100; i++) {
      for (let f of [run, indirect, reexport]) {
        assertDeepEq(f(receiver, 7), expected);
      }
    }
  }
}

// Natives, including ones that throw.
{
  let { run } = make("(param i32 i32) (result externref)",
                     bind(Number.prototype.toString),
                     getArgs);
  for (let i = 0; i < 2000; i++) {
    assertEq(run(i, 16), i.toString(16));
  }
  assertThrowsInstanceOf(() => run(1, 99), RangeError);
}
{
  let { run } = make("(param externref) (result externref)",
                     bind(String.prototype.toUpperCase), "local.get 0");
  for (let i = 0; i < 200; i++) {
    assertEq(run("a" + i), "A" + i);
    assertThrowsInstanceOf(() => run(null), TypeError);
  }
}

// Each number of parameters, including more than have a wrapper.
for (let n = 1; n <= 8; n++) {
  let params = "i32 ".repeat(n);
  let gets = Array.from({ length: n }, (_, i) => `local.get ${i}`).join(" ");
  let { run } = make(`(param ${params}) (result externref)`,
                     bind(function () { "use strict"; return [this, ...arguments]; }),
                     gets);
  let args = Array.from({ length: n }, (_, i) => i + 1);
  for (let i = 0; i < 100; i++) {
    assertDeepEq(run(...args), args);
  }
}

// A target in another realm.
{
  let other = newGlobal({ sameCompartmentAs: this });
  let target = other.eval("(function () { return this; })");
  let { run } = make("(param externref) (result externref)", bind(target),
                     "local.get 0");
  for (let i = 0; i < 100; i++) {
    assertEq(run(null), other);
  }
}
