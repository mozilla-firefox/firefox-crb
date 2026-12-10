// Enumeration and integrity-level checks involving sparse elements.

function makeSparse() {
  var o = {a: 1};
  o[4294967294] = "max";
  o[3000000000] = "large";
  o[100000] = "x";
  o[2] = "two";
  o[0] = "zero";
  o.b = 2;
  return o;
}

function testKeys() {
  var o = makeSparse();
  var expected = ["0", "2", "100000", "3000000000", "4294967294", "a", "b"];
  assertEq(Object.keys(o).join(), expected.join());
  assertEq(Reflect.ownKeys(o).join(), expected.join());
  var forIn = [];
  for (var k in o) {
    forIn.push(k);
  }
  assertEq(forIn.join(), expected.join());

  Object.defineProperty(o, 3000000000, {enumerable: false});
  Object.defineProperty(o, 2, {enumerable: false});
  assertEq(Object.keys(o).join(), "0,100000,4294967294,a,b");
  assertEq(Object.getOwnPropertyNames(o).join(), expected.join());

  var proto = makeSparse();
  var child = Object.create(proto);
  child[1] = "one";
  child[3000000001] = "child";
  var forIn = [];
  for (var k in child) {
    forIn.push(k);
  }
  assertEq(forIn.join(),
           "1,3000000001,0,2,100000,3000000000,4294967294,a,b");
}
testKeys();

function testIntegrity() {
  var o = makeSparse();
  Object.preventExtensions(o);
  assertEq(Object.isSealed(o), false);
  assertEq(Object.isFrozen(o), false);
  for (var k of Reflect.ownKeys(o)) {
    if (k !== "4294967294") {
      Object.defineProperty(o, k, {configurable: false, writable: false});
    }
  }
  assertEq(Object.isSealed(o), false);
  assertEq(Object.isFrozen(o), false);
  Object.defineProperty(o, 4294967294, {configurable: false});
  assertEq(Object.isSealed(o), true);
  assertEq(Object.isFrozen(o), false);
  Object.defineProperty(o, 4294967294, {writable: false});
  assertEq(Object.isFrozen(o), true);

  var o2 = makeSparse();
  Object.freeze(o2);
  assertEq(Object.isFrozen(o2), true);
  assertEq(Object.isSealed(o2), true);

  var o3 = {};
  Object.defineProperty(o3, 3000000000, {get() {}, configurable: false});
  Object.preventExtensions(o3);
  assertEq(Object.isFrozen(o3), true);
}
testIntegrity();

function testArrayLength() {
  var arr = [1, 2, 3];
  arr[4294967294] = "max";
  arr[3000000000] = "large";
  arr[100000] = "x";
  assertEq(arr.length, 4294967295);
  arr.length = 3000000001;
  assertEq(arr.length, 3000000001);
  assertEq(arr[4294967294], undefined);
  assertEq(arr[3000000000], "large");
  arr.length = 100001;
  assertEq(Object.keys(arr).join(), "0,1,2,100000");
  arr.length = 2;
  assertEq(Object.keys(arr).join(), "0,1");

  var arr2 = [1, 2, 3];
  arr2[3000000000] = 1;
  Object.defineProperty(arr2, 2000000000, {value: 1, configurable: false});
  arr2.length = 5;
  assertEq(arr2.length, 2000000001);
  assertEq(arr2[3000000000], undefined);
  assertEq(arr2[2000000000], 1);
}
testArrayLength();

function testSlice() {
  var arr = [];
  arr[1000000] = "a";
  arr[2000000] = "b";
  arr[5] = "c";
  var proto = [];
  proto[1500000] = "p";
  Object.setPrototypeOf(arr, proto);
  var res = arr.slice(4, 1600000);
  assertEq(res.length, 1599996);
  assertEq(Object.keys(res).join(), "1,999996,1499996");
  assertEq(res[1499996], "p");
}
testSlice();

function testSparsified() {
  var arr = [1, 2, 3, 4, 5];
  sparsifyElements(arr, "all");
  assertEq(Object.keys(arr).join(), "0,1,2,3,4");
  Object.freeze(arr);
  assertEq(Object.isFrozen(arr), true);

  var obj = {0: 0, 1: 1, 2: 2, 3: 3};
  sparsifyElements(obj, "alternate");
  var forIn = [];
  for (var k in obj) {
    forIn.push(k);
  }
  assertEq(forIn.join(), "0,1,2,3");
  Object.seal(obj);
  assertEq(Object.isSealed(obj), true);
  assertEq(Object.isFrozen(obj), false);
}
testSparsified();

function testIteratorCache() {
  function keys(o) {
    var res = [];
    for (var k in o) {
      res.push(k);
    }
    return res.join();
  }
  var o = {a: 1};
  o[100000] = 1;
  for (var i = 0; i < 10; i++) {
    assertEq(keys(o), "100000,a");
    assertEq(Object.keys(o).join(), "100000,a");
  }
  o[200000] = 2;
  assertEq(keys(o), "100000,200000,a");
  assertEq(Object.keys(o).join(), "100000,200000,a");
  delete o[100000];
  assertEq(keys(o), "200000,a");
  assertEq(Object.keys(o).join(), "200000,a");

  var proto = {p: 1};
  proto[100000] = 1;
  var child = Object.create(proto);
  child.c = 1;
  for (var i = 0; i < 10; i++) {
    assertEq(keys(child), "c,100000,p");
  }
  proto[200000] = 2;
  assertEq(keys(child), "c,100000,200000,p");
}
testIteratorCache();
