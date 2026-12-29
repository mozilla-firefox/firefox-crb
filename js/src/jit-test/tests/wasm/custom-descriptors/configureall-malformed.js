// configureAll decodes a wasm-provided payload, so every malformed input has to
// come back as an error rather than a crash.

const module = (protos, funcs, data, payload) => wasmEvalText(`(module
  (import "env" "p" (global $p (ref extern)))
  (type $prototypes (array (mut externref)))
  (type $functions (array (mut funcref)))
  (type $data (array (mut i8)))
  (type $configureAll (func (param (ref null $prototypes))
                            (param (ref null $functions))
                            (param (ref null $data))
                            (param externref)))
  (import "wasm:js/prototypes" "configureAll" (func $configureAll (type $configureAll)))
  (data $d "${payload}")
  (func (export "go")
    (call $configureAll ${protos} ${funcs} ${data} (ref.null extern))))`,
  { env: { p: {} } }, { builtins: ["js/prototypes"] });

const PROTOS = "(array.new_fixed $prototypes 1 (global.get $p))";
const FUNCS = "(array.new_default $functions (i32.const 0))";
const data = n => `(array.new_data $data $d (i32.const 0) (i32.const ${n}))`;
// One protoconfig with no parent, no constructors and no methods.
const MINIMAL = "\\01\\7f\\00\\00";

// A valid payload configures nothing and succeeds.
module(PROTOS, FUNCS, data(4), MINIMAL).exports.go();

function assertNullTrap(ins) {
  assertErrorMessage(() => ins.exports.go(), WebAssembly.RuntimeError,
                     /dereferencing null pointer/);
}

function assertFails(ins) {
  assertErrorMessage(() => ins.exports.go(), Error, /configureAll/);
}

// Null arrays.
assertNullTrap(module("(ref.null $prototypes)", FUNCS, data(4), MINIMAL));
assertNullTrap(module(PROTOS, "(ref.null $functions)", data(4), MINIMAL));
assertNullTrap(module(PROTOS, FUNCS, "(ref.null $data)", MINIMAL));

// Null elements: a default array of references holds nulls. A null prototype
// is allowed as long as nothing is installed on it.
const NULL_PROTOS = "(array.new_default $prototypes (i32.const 1))";
module(NULL_PROTOS, FUNCS, data(4), MINIMAL).exports.go();
assertErrorMessage(
  () => module(NULL_PROTOS, "(array.new_default $functions (i32.const 1))",
               data(7), "\\01\\7f\\00\\01\\00\\01x").exports.go(),
  TypeError, /require a prototype object/);
// One methodconfig naming "x", against a functions array holding one null.
assertFails(module(PROTOS, "(array.new_default $functions (i32.const 1))",
                   data(7), "\\01\\7f\\00\\01\\00\\01x"));

// Trailing bytes, whatever the ratio of consumed to remaining.
assertFails(module(PROTOS, FUNCS, data(7), "\\01\\7f\\00\\00\\ff\\ff\\ff"));
assertFails(module(PROTOS, FUNCS, data(11),
                   "\\00\\ff\\ff\\ff\\ff\\ff\\ff\\ff\\ff\\ff\\ff"));

// More protoconfigs than the prototypes array holds.
assertFails(module(PROTOS, FUNCS, data(4), "\\03\\7f\\00\\00"));

// At most one constructorconfig per prototype.
assertFails(module(PROTOS, "(array.new_default $functions (i32.const 2))",
                   data(10), "\\01\\7f\\02\\01a\\00\\01b\\00\\00"));
