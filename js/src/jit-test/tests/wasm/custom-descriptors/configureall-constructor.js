// |jit-test| -P wasm_custom_descriptors; skip-if: !wasmCustomDescriptorsEnabled()
// The object that a configured constructor creates when the wasm function
// returns a primitive.

let proto = {};
let constructors = {};
wasmEvalText(`(module
  (import "env" "p" (global $p (ref extern)))
  (import "env" "constructors" (global $c externref))
  (type $prototypes (array (mut externref)))
  (type $functions (array (mut funcref)))
  (type $data (array (mut i8)))
  (type $configureAll (func (param (ref null $prototypes))
                            (param (ref null $functions))
                            (param (ref null $data))
                            (param externref)))
  (import "wasm:js/prototypes" "configureAll" (func $configureAll (type $configureAll)))
  (func $new (result i32) (i32.const 1))
  (elem declare func $new)
  (data $d "\\01\\7f\\01\\01A\\00\\00")
  (func $start
    (call $configureAll
      (array.new_fixed $prototypes 1 (global.get $p))
      (array.new_fixed $functions 1 (ref.func $new))
      (array.new_data $data $d (i32.const 0) (i32.const 7))
      (global.get $c)))
  (start $start))`,
  { env: { p: proto, constructors } }, { builtins: ["js/prototypes"] });

let { A } = constructors;
assertEq(A(), 1);
assertEq(Object.getPrototypeOf(new A()), proto);
assertEq(Object.getPrototypeOf(Reflect.construct(A, [])), proto);

class B extends A {}
assertEq(Object.getPrototypeOf(new B()), B.prototype);

function NoPrototype() {}
NoPrototype.prototype = 1;
assertEq(Object.getPrototypeOf(Reflect.construct(A, [], NoPrototype)),
         Object.prototype);

let other = newGlobal();
let fn = other.eval("function f() {}; f.prototype = null; f");
assertEq(Object.getPrototypeOf(Reflect.construct(A, [], fn)),
         other.Object.prototype);

// newTarget.prototype is read before the function is called, whether or not the
// constructor has too many parameters to be self-hosted.
for (let nparams of [0, 9]) {
  let log = [];
  let ctors = {};
  wasmEvalText(`(module
    (import "env" "p" (global $p (ref extern)))
    (import "env" "constructors" (global $c externref))
    (import "env" "called" (func $called))
    (type $prototypes (array (mut externref)))
    (type $functions (array (mut funcref)))
    (type $data (array (mut i8)))
    (import "wasm:js/prototypes" "configureAll"
      (func $configureAll (param (ref null $prototypes))
                          (param (ref null $functions))
                          (param (ref null $data))
                          (param externref)))
    (func $new ${"(param i32) ".repeat(nparams)} (call $called))
    (elem declare func $new)
    (data $d "\\01\\7f\\01\\01A\\00\\00")
    (func $start
      (call $configureAll
        (array.new_fixed $prototypes 1 (global.get $p))
        (array.new_fixed $functions 1 (ref.func $new))
        (array.new_data $data $d (i32.const 0) (i32.const 7))
        (global.get $c)))
    (start $start))`,
    { env: { p: {}, constructors: ctors, called: () => log.push("call") } },
    { builtins: ["js/prototypes"] });

  let newTarget = new Proxy(ctors.A, {
    get(target, key) {
      log.push(key);
      return Reflect.get(target, key);
    },
  });
  Reflect.construct(ctors.A, [], newTarget);
  assertEq(log.join(), "prototype,call");
}
