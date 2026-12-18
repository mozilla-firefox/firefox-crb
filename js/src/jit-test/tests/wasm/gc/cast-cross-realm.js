// Objects of the same type allocated in different realms have different shapes.
// Check that casts still work across realms, for shallow and deep types.

const depth = 12;

let types = `(type $t0 (sub (struct (field i32))))\n`;
for (let i = 1; i < depth; i++) {
  types += `(type $t${i} (sub $t${i - 1} (struct (field i32))))\n`;
}
types += `(type $final (sub final $t${depth - 1} (struct (field i32))))\n`;
types += `(type $array (array i32))\n`;

const allTypes = [];
for (let i = 0; i < depth; i++) {
  allTypes.push(`$t${i}`);
}
allTypes.push("$final");

let funcs = "";
for (const t of allTypes) {
  const name = t.slice(1);
  funcs += `
    (func (export "make_${name}") (result anyref)
      (struct.new ${t} (i32.const 0)))
    (func (export "test_${name}") (param anyref) (result i32)
      (ref.test (ref ${t}) (local.get 0)))
    (func (export "cast_${name}") (param anyref) (result anyref)
      (ref.cast (ref null ${t}) (local.get 0)))`;
}
funcs += `
  (func (export "make_array") (result anyref)
    (array.new_default $array (i32.const 1)))
  (func (export "test_array") (param anyref) (result i32)
    (ref.test (ref $array) (local.get 0)))
  (func (export "test_struct") (param anyref) (result i32)
    (ref.test (ref struct) (local.get 0)))
  (func (export "test_abstract_array") (param anyref) (result i32)
    (ref.test (ref array) (local.get 0)))`;

const bytes = wasmTextToBinary(`(module ${types} ${funcs})`);

const local = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
const g = newGlobal({ sameCompartmentAs: this });
g.bytes = bytes;
const remote = g.eval(
  `new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports`
);

// Index of a type in the subtype chain; $final is below all $tN.
function level(t) {
  return t === "$final" ? depth : Number(t.slice(2));
}

function isSubtype(sub, sup) {
  if (sup === "$final") {
    return sub === "$final";
  }
  return level(sub) >= level(sup);
}

for (let iter = 0; iter < 2; iter++) {
  for (const [maker, tester, RuntimeError] of [
    [local, local, WebAssembly.RuntimeError],
    [local, remote, g.WebAssembly.RuntimeError],
    [remote, local, WebAssembly.RuntimeError],
    [remote, remote, g.WebAssembly.RuntimeError],
  ]) {
    for (const sub of allTypes) {
      const obj = maker[`make_${sub.slice(1)}`]();
      assertEq(tester.test_struct(obj), 1);
      assertEq(tester.test_abstract_array(obj), 0);
      assertEq(tester.test_array(obj), 0);
      for (const sup of allTypes) {
        const expected = isSubtype(sub, sup);
        assertEq(tester[`test_${sup.slice(1)}`](obj), expected ? 1 : 0);
        if (expected) {
          assertEq(tester[`cast_${sup.slice(1)}`](obj), obj);
        } else {
          assertErrorMessage(
            () => tester[`cast_${sup.slice(1)}`](obj),
            RuntimeError,
            /bad cast/
          );
        }
      }
    }

    const array = maker.make_array();
    assertEq(tester.test_array(array), 1);
    assertEq(tester.test_abstract_array(array), 1);
    assertEq(tester.test_struct(array), 0);
    assertEq(tester.test_t0(array), 0);
  }
}
