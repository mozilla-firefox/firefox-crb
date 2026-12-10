// Get, set and define for sparse elements: data properties, accessors,
// read-only properties, and lookups through the prototype chain.

function test(makeObj) {
  var log = [];
  var obj = makeObj();
  obj[2000] = 1;
  Object.defineProperty(obj, 3000, {get() { log.push("get"); return 2; },
                                    set(v) { log.push("set" + v); },
                                    enumerable: true, configurable: true});
  Object.defineProperty(obj, 4000, {value: 3, writable: false,
                                    enumerable: false, configurable: true});
  Object.defineProperty(obj, 5000, {get() { return this; }, configurable: true});

  for (var i = 0; i < 50; i++) {
    assertEq(obj[2000], 1);
    assertEq(obj[3000], 2);
    assertEq(obj[4000], 3);
    assertEq(obj[5000], obj);
  }
  assertEq(log.length, 50);
  log.length = 0;

  obj[2000] = 10;
  assertEq(obj[2000], 10);
  obj[3000] = 20;
  assertEq(log.join(), "set20");
  obj[4000] = 30;
  assertEq(obj[4000], 3);
  assertEq((function() { "use strict"; try { obj[4000] = 30; } catch (e) { return e instanceof TypeError; } return false; })(), true);
  assertEq(Reflect.set(obj, 4000, 30), false);
  assertEq((function() { "use strict"; try { obj[5000] = 1; } catch (e) { return e instanceof TypeError; } return false; })(), true);

  var desc = Object.getOwnPropertyDescriptor(obj, 2000);
  assertEq(JSON.stringify(desc), '{"value":10,"writable":true,"enumerable":true,"configurable":true}');
  desc = Object.getOwnPropertyDescriptor(obj, 3000);
  assertEq(typeof desc.get, "function");
  assertEq(typeof desc.set, "function");
  assertEq(desc.enumerable, true);
  desc = Object.getOwnPropertyDescriptor(obj, 4000);
  assertEq(JSON.stringify(desc), '{"value":3,"writable":false,"enumerable":false,"configurable":true}');

  // Redundant and partial redefinitions.
  var getter = Object.getOwnPropertyDescriptor(obj, 3000).get;
  Object.defineProperty(obj, 3000, {get: getter});
  assertEq(Object.getOwnPropertyDescriptor(obj, 3000).get, getter);
  Object.defineProperty(obj, 3000, {set: undefined});
  assertEq(Object.getOwnPropertyDescriptor(obj, 3000).set, undefined);
  assertEq(Object.getOwnPropertyDescriptor(obj, 3000).get, getter);
  Object.defineProperty(obj, 3000, {enumerable: false});
  assertEq(Object.getOwnPropertyDescriptor(obj, 3000).get, getter);
  Object.defineProperty(obj, 4000, {value: 3});
  Object.defineProperty(obj, 4000, {writable: true});
  obj[4000] = 40;
  assertEq(obj[4000], 40);
  Object.defineProperty(obj, 2000, {get() { return 5; }});
  assertEq(obj[2000], 5);
  Object.defineProperty(obj, 2000, {value: 6});
  assertEq(obj[2000], 6);
  assertEq(Object.getOwnPropertyDescriptor(obj, 2000).writable, false);

  // Prototype chain and receivers.
  var child = Object.create(obj);
  assertEq(child[2000], 6);
  assertEq(child[5000], child);
  // The setter for 3000 was removed above.
  log.length = 0;
  child[3000] = 7;
  assertEq(log.join(), "");
  assertEq(Object.hasOwn(child, 3000), false);
  assertEq(Reflect.set(child, 3000, 7), false);
  child[4000] = 8;
  assertEq(Object.hasOwn(child, 4000), true);
  assertEq(obj[4000], 40);
  var receiver = {};
  assertEq(Reflect.get(obj, 5000, receiver), receiver);
  assertEq(Reflect.set(obj, 4000, 9, receiver), true);
  assertEq(receiver[4000], 9);

  delete obj[2000];
  assertEq(2000 in obj, false);
  Object.defineProperty(obj, 6000, {value: 1, configurable: false});
  assertEq(delete obj[6000], false);
  assertEq(obj[6000], 1);
}

test(() => ({}));
test(() => []);
test(() => { var a = [1, 2, 3]; sparsifyElements(a); return a; });
test(() => { var o = {0: 1, 1: 2, 2: 3}; sparsifyElements(o, "alternate"); return o; });

// Arguments object elements are stored as indexed custom data properties.
function testMapped(a, b) {
  assertEq(arguments[0], a);
  arguments[0] = 10;
  assertEq(a, 10);
  a = 11;
  assertEq(arguments[0], 11);
  assertEq(JSON.stringify(Object.getOwnPropertyDescriptor(arguments, 1)),
           '{"value":' + b + ',"writable":true,"enumerable":true,"configurable":true}');
  Object.defineProperty(arguments, 1, {enumerable: false});
  assertEq(Object.getOwnPropertyDescriptor(arguments, 1).enumerable, false);
  assertEq(Object.keys(arguments).join(), "0");
  arguments[1] = 12;
  assertEq(b, 12);
  Object.defineProperty(arguments, 0, {value: 13, writable: false});
  assertEq(arguments[0], 13);
  assertEq(a, 13);
  a = 14;
  assertEq(arguments[0], 13);
  delete arguments[1];
  assertEq(1 in arguments, false);
  assertEq(b, 12);
}
function testUnmapped(a, b) {
  "use strict";
  arguments[0] = 10;
  assertEq(a, 1);
  assertEq(arguments[0], 10);
  Object.defineProperty(arguments, 1, {configurable: false});
  assertEq(Reflect.deleteProperty(arguments, 1), false);
  assertEq(Object.getOwnPropertyDescriptor(arguments, 1).configurable, false);
  return [...arguments].join();
}
for (var i = 0; i < 20; i++) {
  testMapped(1, 2);
  assertEq(testUnmapped(1, 2), "10,2");
}
