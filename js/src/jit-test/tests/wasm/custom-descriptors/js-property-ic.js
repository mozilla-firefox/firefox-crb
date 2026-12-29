// |jit-test| -P wasm_custom_descriptors; skip-if: !wasmCustomDescriptorsEnabled()
// Property reads on wasm GC objects that go to the prototype chain, repeated so
// that inline caches are attached and then invalidated.

let { exports } = wasmEvalText(`(module
  (rec
    (type $S (sub (descriptor $D) (struct)))
    (type $D (sub (describes $S) (struct (field externref)))))
  (func (export "make") (param externref) (result externref)
    (extern.convert_any
      (struct.new_desc $S (struct.new $D (local.get 0)))))
)`);

function readX(o) { return o.x; }
function readElem(o, k) { return o[k]; }
function callM(o) { return o.m(); }

function check(fn, expected) {
  for (let i = 0; i < 100; i++) {
    assertEq(fn(), expected);
  }
}

let holder = { x: 1, m() { return 10; } };
let middle = Object.create(holder);
let proto = Object.create(middle);
let o = exports.make(proto);

check(() => readX(o), 1);
check(() => readElem(o, "x"), 1);
check(() => callM(o), 10);

// Change the slot value on the holder.
holder.x = 2;
holder.m = () => 20;
check(() => readX(o), 2);
check(() => callM(o), 20);

// Shadow between the receiver and the holder.
middle.x = 3;
check(() => readX(o), 3);
proto.x = 4;
check(() => readX(o), 4);
delete proto.x;
delete middle.x;
check(() => readX(o), 2);

// Change a prototype link in the middle of the chain.
Object.setPrototypeOf(middle, { x: 5, m: () => 50 });
check(() => readX(o), 5);
check(() => callM(o), 50);
Object.setPrototypeOf(proto, { x: 6, m: () => 60 });
check(() => readX(o), 6);
check(() => callM(o), 60);

// Getters receive the wasm object, and can be redefined.
Object.defineProperty(proto, "x", {
  configurable: true,
  get() { "use strict"; return this; },
});
check(() => readX(o), o);
Object.defineProperty(proto, "x", { configurable: true, get: () => 7 });
check(() => readX(o), 7);
Object.defineProperty(proto, "x", {
  configurable: true,
  get: Object.prototype.toString,
});
check(() => readX(o), "[object Object]");
delete proto.x;
check(() => readX(o), 6);

// Missing properties, then added ones.
let p2 = {};
let o2 = exports.make(p2);
check(() => readX(o2), undefined);
Object.prototype.x = 8;
check(() => readX(o2), 8);
delete Object.prototype.x;
p2.x = 9;
check(() => readX(o2), 9);

// Receivers of one type with different or no prototypes at the same site.
let others = [1, 2, 3, 4, 5, 6, 7, 8].map(n => exports.make({ x: n }));
let none = exports.make(null);
for (let i = 0; i < 200; i++) {
  assertEq(readX(others[i % 8]), (i % 8) + 1);
  assertEq(readX(o2), 9);
  assertEq(readX(none), undefined);
}

// Inherited from an object that is itself a wasm object.
let inner = exports.make({ x: 11 });
let outer = exports.make(inner);
check(() => readX(outer), 11);

// More shapes at one site than an inline cache holds, then plain objects.
let many = [];
let plain = [];
for (let i = 0; i < 20; i++) {
  many.push(exports.make({ x: i }));
  plain.push({ x: i, ["p" + i]: 0 });
}
function readMany(o) { return o.x; }
for (let objs of [many, plain, many]) {
  for (let i = 0; i < 2000; i++) {
    assertEq(readMany(objs[i % 20]), i % 20);
  }
}
