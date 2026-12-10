// Freezing and sealing objects that only have sparse elements, and densifying
// sparse elements.

function testFreezeSparseOnly() {
  var o = {};
  o[3000000000] = 1;
  o[100000] = {};
  Object.freeze(o);
  assertEq(Object.isFrozen(o), true);
  o[100000] = 2;
  assertEq(typeof o[100000], "object");
  var desc = Object.getOwnPropertyDescriptor(o, 3000000000);
  assertEq(desc.writable, false);
  assertEq(desc.configurable, false);
  var threw = false;
  try {
    (function() {
      "use strict";
      o[3000000000] = 5;
    })();
  } catch (e) {
    threw = true;
  }
  assertEq(threw, true);
  assertEq(o[3000000000], 1);
}
testFreezeSparseOnly();

function testSealSparseOnly() {
  var a = [];
  a[100000] = 1;
  Object.seal(a);
  assertEq(Object.isSealed(a), true);
  assertEq(Object.isFrozen(a), false);
  assertEq(delete a[100000], false);
  a[100000] = 2;
  assertEq(a[100000], 2);
}
testSealSparseOnly();

function testDensify() {
  // Fill an array backwards so the elements start out sparse.
  var arr = [];
  for (var i = 199; i >= 0; i--) {
    arr[i] = i;
  }
  for (var i = 0; i < 200; i++) {
    assertEq(arr[i], i);
  }
  assertEq(arr.length, 200);
  assertEq(Object.keys(arr).length, 200);

  var obj = {};
  for (var i = 99; i >= 0; i--) {
    obj[i] = i * 2;
  }
  for (var i = 0; i < 100; i++) {
    assertEq(obj[i], i * 2);
  }
  assertEq(Object.keys(obj).join(), Object.keys(arr).slice(0, 100).join());
}
testDensify();

function testManyElements() {
  var o = {a: 1};
  for (var i = 0; i < 1000; i++) {
    o[1000000 + i * 3] = i;
  }
  for (var i = 0; i < 1000; i += 2) {
    delete o[1000000 + i * 3];
  }
  assertEq(Object.keys(o).length, 501);
  assertEq(o[1000000 + 999 * 3], 999);
  assertEq(o[1000000 + 998 * 3], undefined);
  assertEq(o.a, 1);
}
testManyElements();
