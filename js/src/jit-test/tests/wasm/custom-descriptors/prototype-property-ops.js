// Property operations on a described object go through its JS prototype.

let log = [];
let proto = {
  dataProp: 42,
  get accessor() { return "got"; },
  set accessor(v) { log.push(v); },
  method() { return "called"; },
};

let ins = wasmEvalText(`(module
  (import "env" "proto" (global $proto (ref extern)))
  (rec
    (type $S (descriptor $S.desc) (struct (field $v (mut i32))))
    (type $S.desc (describes $S) (struct (field (ref extern)))))
  (type $P (struct (field i32)))
  (global $desc (ref (exact $S.desc)) (struct.new $S.desc (global.get $proto)))
  (func (export "make") (result (ref $S))
    (struct.new_desc $S (i32.const 7) (global.get $desc)))
  (func (export "makePlain") (result (ref $P))
    (struct.new $P (i32.const 1))))`, { env: { proto } });

let s = ins.exports.make();
assertEq(Object.getPrototypeOf(s), proto);

// Reads and calls resolve on the prototype.
assertEq(s.dataProp, 42);
assertEq(s.accessor, "got");
assertEq(s.method(), "called");

// So do presence checks.
assertEq("dataProp" in s, true);
assertEq("absent" in s, false);
assertEq(Reflect.has(s, "method"), true);
assertEq(Object.prototype.hasOwnProperty.call(s, "dataProp"), false);
assertEq(Object.keys(s).length, 0);

let enumerated = [];
for (let k in s) {
  enumerated.push(k);
}
assertEq(enumerated.includes("dataProp"), true);

// A setter on the prototype runs with this object as the receiver.
s.accessor = 5;
assertEq(log.length, 1);
assertEq(log[0], 5);

// An inherited data property cannot be shadowed, since the object has no room
// for own properties: ignored when sloppy, TypeError when strict.
s.dataProp = 9;
assertEq(s.dataProp, 42);
assertErrorMessage(() => { "use strict"; s.dataProp = 9; }, TypeError, /read-only/);

// An object without a descriptor has no prototype. Both kinds behave like empty
// sealed objects.
let plain = ins.exports.makePlain();
assertEq(Object.getPrototypeOf(plain), null);
assertEq("anything" in plain, false);
for (let obj of [s, plain]) {
  assertEq(Object.isSealed(obj), true);
  Object.freeze(obj);
  Object.preventExtensions(obj);
  assertEq(delete obj.absent, true);
  assertEq(Reflect.set(obj, "absent", 1), false);
  assertErrorMessage(() => { "use strict"; obj.absent = 1; }, TypeError, /./);

  let child = Object.create(obj);
  child.absent = 1;
  assertEq(Object.hasOwn(child, "absent"), true);
}
