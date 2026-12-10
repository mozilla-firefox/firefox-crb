// Sparse elements combined with dense element growth, shrinking, shifting and
// GC (the sparse elements map is stored after the dense elements).

function check(arr, n, sparse, large = true) {
  assertEq(arr[3000000000], large ? "large" : undefined);
  assertEq(arr[sparse], "sparse");
  for (var i = 0; i < n; i++) {
    assertEq(arr[i], i);
  }
}

function testGrowShrink() {
  for (var nursery of [true, false]) {
    var arr = [];
    if (!nursery) {
      gc();
    }
    arr[3000000000] = "large";
    arr[100000] = "sparse";
    for (var i = 0; i < 200; i++) {
      arr[i] = i;
      if (i % 50 === 0) {
        minorgc();
      }
    }
    check(arr, 200, 100000);
    gc();
    arr.length = 100001;
    check(arr, 200, 100000, false);
    arr.length = 200;
    assertEq(arr[100000], undefined);
    for (var i = 0; i < 150; i++) {
      arr.pop();
    }
    minorgc();
    gc();
    arr[3000000000] = "large";
    arr[100000] = "sparse";
    check(arr, 50, 100000);
  }
}
testGrowShrink();

function testShiftUnshift() {
  // Shift elements while the array is still dense, then add sparse elements so
  // that the sparse elements map is added to elements with shifted elements.
  var arr = [];
  for (var i = 0; i < 100; i++) {
    arr.push(i);
  }
  for (var i = 0; i < 30; i++) {
    assertEq(arr.shift(), i);
  }
  minorgc();
  arr[3000000000] = "large";
  arr[1000000] = "sparse";
  for (var i = 0; i < 70; i++) {
    assertEq(arr[i], i + 30);
  }

  // Grow the dense elements. This can move the shifted elements.
  for (var i = 70; i < 300; i++) {
    arr[i] = i + 30;
  }
  gc();
  assertEq(arr[3000000000], "large");
  assertEq(arr[1000000], "sparse");
  for (var i = 0; i < 300; i++) {
    assertEq(arr[i], i + 30);
  }

  var arr2 = [];
  for (var i = 0; i < 100; i++) {
    arr2.push(i);
  }
  for (var i = 0; i < 20; i++) {
    arr2.shift();
  }
  arr2[100000] = "sparse";
  for (var i = 19; i >= 0; i--) {
    arr2.unshift(i);
  }
  minorgc();
  assertEq(arr2[100000 + 20], "sparse");
  for (var i = 0; i < 100; i++) {
    assertEq(arr2[i], i);
  }
}
testShiftUnshift();

function testFreeze() {
  var arr = [1, 2, 3, 4, 5, 6, 7, 8];
  arr.length = 3;
  arr[4000000000] = "large";
  Object.freeze(arr);
  gc();
  assertEq(arr[4000000000], "large");
  assertEq(arr[0], 1);
  assertEq(arr[2], 3);
  assertEq(arr[3], undefined);
  assertEq(Object.isFrozen(arr), true);

  var obj = {};
  obj[4000000000] = "only-sparse";
  Object.freeze(obj);
  minorgc();
  assertEq(obj[4000000000], "only-sparse");
  assertEq(Object.isFrozen(obj), true);
}
testFreeze();

function testMany() {
  var objs = [];
  for (var i = 0; i < 500; i++) {
    var o = i % 2 ? [] : {};
    o[i * 1000 + 100000] = i;
    for (var j = 0; j < i % 20; j++) {
      o[j] = j;
    }
    objs.push(o);
  }
  minorgc();
  gc();
  for (var i = 0; i < 500; i++) {
    var o = objs[i];
    assertEq(o[i * 1000 + 100000], i);
    for (var j = 0; j < i % 20; j++) {
      assertEq(o[j], j);
    }
  }
}
testMany();
