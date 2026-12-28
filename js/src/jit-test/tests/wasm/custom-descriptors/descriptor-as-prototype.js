// A described object can be used as a JS prototype. Its shape holds the
// descriptor, so the shape caches that key off a prototype's shape must leave
// it alone.

let proto = {};
let ins = wasmEvalText(`(module
  (import "env" "proto" (global $proto (ref extern)))
  (rec
    (type $S (descriptor $S.desc) (struct (field $v (mut i32))))
    (type $S.desc (describes $S) (struct (field (ref extern)))))
  (global $desc (ref (exact $S.desc)) (struct.new $S.desc (global.get $proto)))
  (func (export "make") (result (ref $S))
    (struct.new_desc $S (i32.const 7) (global.get $desc)))
  (func (export "descOf") (param (ref null $S)) (result (ref null $S.desc))
    (ref.get_desc $S (local.get 0)))
  (func (export "theDesc") (result (ref null $S.desc))
    (global.get $desc)))`, { env: { proto } });

let s = ins.exports.make();
assertEq(Object.getPrototypeOf(s), proto);
assertEq(ins.exports.descOf(s), ins.exports.theDesc());

// The second allocation with the same prototype hits the initial shape table,
// which is where the prototype's shape cache gets written.
for (let i = 0; i < 3; i++) {
  let child = Object.create(s);
  assertEq(Object.getPrototypeOf(child), s);
}

assertEq(ins.exports.descOf(s), ins.exports.theDesc());
gc();
assertEq(ins.exports.descOf(s), ins.exports.theDesc());

// A struct without a descriptor can be a prototype too.
let plain = wasmEvalText(`(module
  (type $P (struct))
  (func (export "make") (result anyref) struct.new $P))`).exports.make();
assertEq(Object.getPrototypeOf(Object.create(plain)), plain);
