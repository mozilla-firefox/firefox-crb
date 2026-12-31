// |jit-test| -P wasm_custom_descriptors; skip-if: !wasmCustomDescriptorsEnabled()
// Property writes on wasm GC objects that reach setters on the prototype chain,
// repeated so that inline caches are attached and then invalidated.

let { exports } = wasmEvalText(`(module
  (rec
    (type $S (sub (descriptor $D) (struct)))
    (type $D (sub (describes $S) (struct (field externref)))))
  (func (export "make") (param externref) (result externref)
    (extern.convert_any
      (struct.new_desc $S (struct.new $D (local.get 0)))))
)`);

function write(o, v) { "use strict"; o.x = v; }
function writeElem(o, k, v) { "use strict"; o[k] = v; }

let log = [];
let holder = {
  set x(v) { "use strict"; log.push("holder", this, v); },
};
let middle = Object.create(holder);
let proto = Object.create(middle);
let o = exports.make(proto);

function check(fn, who) {
  for (let i = 0; i < 100; i++) {
    log.length = 0;
    fn(i);
    assertEq(log.length, 3);
    assertEq(log[0], who);
    assertEq(log[1], o);
    assertEq(log[2], i);
  }
}
function checkThrows(fn) {
  for (let i = 0; i < 100; i++) {
    assertThrowsInstanceOf(() => fn(i), TypeError);
  }
}
function assertThrowsInstanceOf(f, ctor) {
  try {
    f();
  } catch (e) {
    assertEq(e instanceof ctor, true);
    return;
  }
  throw new Error("expected an exception");
}

check(i => write(o, i), "holder");
check(i => writeElem(o, "x", i), "holder");

// Replace the setter on the holder.
Object.defineProperty(holder, "x", {
  configurable: true,
  set(v) { "use strict"; log.push("redefined", this, v); },
});
check(i => write(o, i), "redefined");

// Shadow between the receiver and the holder, with a setter and with data.
Object.defineProperty(middle, "x", {
  configurable: true,
  set(v) { "use strict"; log.push("middle", this, v); },
});
check(i => write(o, i), "middle");
Object.defineProperty(middle, "x", { value: 1, writable: true,
                                     configurable: true });
checkThrows(i => write(o, i));
assertEq(middle.x, 1);
delete middle.x;
check(i => write(o, i), "redefined");

// Change a prototype link in the middle of the chain.
Object.setPrototypeOf(middle, {
  set x(v) { "use strict"; log.push("swapped", this, v); },
});
check(i => write(o, i), "swapped");

// An accessor without a setter, and no property at all.
Object.defineProperty(proto, "x", { configurable: true, get: () => 1 });
checkThrows(i => write(o, i));
delete proto.x;
Object.setPrototypeOf(middle, null);
checkThrows(i => write(o, i));

// Native setters receive the wasm object.
Object.defineProperty(proto, "x", {
  configurable: true,
  set: Object.getOwnPropertyDescriptor(Object.prototype, "__proto__").set,
});
for (let i = 0; i < 100; i++) {
  write(o, 1);
}

// Receivers with different prototypes at one site, then plain objects.
let seen = [];
let many = [];
let plain = [];
for (let i = 0; i < 20; i++) {
  many.push(exports.make({ set x(v) { seen[i] = v; } }));
  plain.push({ x: 0, ["p" + i]: 0 });
}
for (let objs of [many, plain, many]) {
  for (let i = 0; i < 2000; i++) {
    write(objs[i % 20], i);
  }
  for (let i = 0; i < 20; i++) {
    assertEq(objs === plain ? plain[i].x : seen[i], 1980 + i);
  }
}
