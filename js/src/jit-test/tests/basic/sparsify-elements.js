// Test the sparsifyElements testing function.

function check(obj, expected) {
  assertEq(JSON.stringify(obj), JSON.stringify(expected));
  assertEq(Object.keys(obj).join(), Object.keys(expected).join());
  var keys = [];
  for (var k in obj) {
    keys.push(k);
  }
  assertEq(keys.join(), Object.keys(expected).join());
  for (var i = 0; i < 12; i++) {
    assertEq(obj[i], expected[i]);
    assertEq(i in obj, i in expected);
  }
}

for (var mode of [undefined, "all", "alternate"]) {
  var arr = [1, 2, , 4, 5, 6, 7, 8, 9, 10];
  var expected = arr.slice();
  sparsifyElements(arr, mode);
  check(arr, expected);
  assertEq(arr.length, 10);

  arr.push(11);
  expected.push(11);
  check(arr, expected);

  arr.length = 5;
  expected.length = 5;
  check(arr, expected);
  assertEq(arr.join(), expected.join());
  assertEq(arr.indexOf(4), 3);
  assertEq(arr.includes(5), true);

  var obj = {0: "a", 1: "b", 3: "d", x: 1, 5: "f"};
  var expectedObj = {0: "a", 1: "b", 3: "d", x: 1, 5: "f"};
  sparsifyElements(obj, mode);
  check(obj, expectedObj);
  delete obj[1];
  delete expectedObj[1];
  check(obj, expectedObj);

  var frozen = [1, 2, 3];
  sparsifyElements(frozen, mode);
  Object.freeze(frozen);
  assertEq(Object.isFrozen(frozen), true);
  assertEq(frozen.join(), "1,2,3");
}

var ex;
try {
  sparsifyElements(Object.freeze([1, 2]));
} catch (e) {
  ex = e;
}
assertEq(ex instanceof Error, true);

ex = undefined;
try {
  sparsifyElements(new Int8Array(2));
} catch (e) {
  ex = e;
}
assertEq(ex instanceof Error, true);
