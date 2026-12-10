// Megamorphic by-value property accesses with index keys above INT32_MAX.

function makeObjects() {
  var objs = [];
  for (var i = 0; i < 20; i++) {
    var o = {};
    o["p" + i] = i;
    objs.push(o);
  }
  return objs;
}

function get(o, k) { return o[k]; }
function has(o, k) { return k in o; }
function hasOwn(o, k) { return Object.hasOwn(o, k); }
function set(o, k, v) { o[k] = v; }

var keys = ["3000000000", "4294967294", "2147483648"];
var objs = makeObjects();

function check(expectPresent) {
  for (var i = 0; i < 1000; i++) {
    var o = objs[i % objs.length];
    var k = keys[i % keys.length];
    assertEq(get(o, k), expectPresent ? k : undefined);
    assertEq(has(o, k), expectPresent);
    assertEq(hasOwn(o, k), expectPresent);
  }
}

check(false);
for (var i = 0; i < 1000; i++) {
  set(objs[i % objs.length], keys[i % keys.length], keys[i % keys.length]);
}
check(true);
for (var obj of objs) {
  for (var key of keys) {
    delete obj[key];
  }
}
check(false);

// Index keys on the prototype.
var protoObjs = [];
for (var i = 0; i < 20; i++) {
  var proto = {};
  proto["q" + i] = i;
  protoObjs.push(Object.create(proto));
}
for (var i = 0; i < 2000; i++) {
  var o = protoObjs[i % protoObjs.length];
  assertEq(get(o, "3000000000"), i > 1000 ? 1 : undefined);
  assertEq(has(o, "3000000000"), i > 1000);
  if (i === 1000) {
    for (var obj of protoObjs) {
      Object.getPrototypeOf(obj)["3000000000"] = 1;
    }
  }
}
