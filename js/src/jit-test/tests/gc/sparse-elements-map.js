// GC tests for the sparse elements map.

function check(o, start, count, getValue) {
  for (var i = 0; i < count; i++) {
    var v = o[start + i * 7];
    assertEq(typeof v, "object");
    assertEq(v.x, getValue(i));
  }
}

function testNurseryOwner() {
  for (var j = 0; j < 20; j++) {
    var o = {};
    for (var i = 0; i < 50; i++) {
      o[1000000 + i * 7] = {x: i};
    }
    minorgc();
    check(o, 1000000, 50, i => i);
    for (var i = 0; i < 50; i++) {
      o[1000000 + i * 7] = {x: i + 1};
    }
    minorgc();
    check(o, 1000000, 50, i => i + 1);
  }
}
testNurseryOwner();

function testTenuredOwner() {
  var o = {};
  o[3000000000] = 1;
  gc();
  for (var j = 0; j < 10; j++) {
    for (var i = 0; i < 50; i++) {
      o[2000000 + i * 7] = {x: i + j};
    }
    minorgc();
    check(o, 2000000, 50, i => i + j);
  }
  gc();
  check(o, 2000000, 50, i => i + 9);
  assertEq(o[3000000000], 1);
}
testTenuredOwner();

function testAccessors() {
  var o = {};
  o[3000000000] = 1;
  gc();
  for (var i = 0; i < 20; i++) {
    let k = i;
    Object.defineProperty(o, 4000000 + i, {get: () => k, configurable: true});
  }
  minorgc();
  gc();
  for (var i = 0; i < 20; i++) {
    assertEq(o[4000000 + i], i);
  }
}
testAccessors();

function testIncremental() {
  var objs = [];
  for (var i = 0; i < 20; i++) {
    var o = {};
    for (var j = 0; j < 20; j++) {
      o[5000000 + j * 7] = {x: j};
    }
    objs.push(o);
  }
  gc();
  startgc(100);
  for (var n = 0; n < 100 && gcstate() !== "NotActive"; n++) {
    for (var o of objs) {
      for (var j = 0; j < 20; j++) {
        if (j % 3 == 0) {
          o[5000000 + j * 7] = {x: j};
        } else if (j % 3 == 1) {
          var v = o[5000000 + j * 7];
          delete o[5000000 + j * 7];
          o[5000000 + j * 7] = v;
        }
      }
    }
    gcslice(100);
  }
  finishgc();
  gc();
  for (var o of objs) {
    check(o, 5000000, 20, i => i);
  }
}
testIncremental();

function testCompacting() {
  var objs = [];
  for (var i = 0; i < 100; i++) {
    var o = {};
    o[6000000] = {x: i};
    o[6000007] = "str" + i;
    objs.push(o);
    objs.push({});
  }
  objs = objs.filter((o, i) => i % 2 == 0);
  gc();
  compact();
  for (var i = 0; i < objs.length; i++) {
    assertEq(objs[i][6000000].x, i);
    assertEq(objs[i][6000007], "str" + i);
  }
}
if (typeof compact === "function") {
  testCompacting();
}

function testFreezeAndDensify() {
  var o = {};
  o[7000000] = {x: 1};
  o[7000001] = {x: 2};
  Object.freeze(o);
  gc();
  assertEq(Object.isFrozen(o), true);
  assertEq(o[7000001].x, 2);

  var arr = [];
  arr[100] = {x: 0};
  for (var i = 0; i < 100; i++) {
    arr[i] = {x: i};
  }
  minorgc();
  gc();
  for (var i = 0; i < 100; i++) {
    assertEq(arr[i].x, i);
  }
}
testFreezeAndDensify();
