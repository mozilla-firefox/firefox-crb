// Object spread/rest and JSON.parse with sparse elements and large index keys.

function testSpread() {
  var o = {a: 1};
  o[3000000000] = "large";
  o[100000] = "x";
  Object.defineProperty(o, 4294967294, {get() { return "getter"; },
                                        enumerable: true});
  Object.defineProperty(o, 200000, {value: "hidden", enumerable: false});
  for (var i = 0; i < 10; i++) {
    var copy = {...o};
    assertEq(Object.keys(copy).join(), "100000,3000000000,4294967294,a");
    assertEq(copy[3000000000], "large");
    assertEq(copy[100000], "x");
    assertEq(copy[4294967294], "getter");
    assertEq(copy[200000], undefined);

    var {a, ...rest} = o;
    assertEq(a, 1);
    assertEq(Object.keys(rest).join(), "100000,3000000000,4294967294");
    assertEq(rest[4294967294], "getter");
  }
}
testSpread();

function testJSON() {
  for (var i = 0; i < 10; i++) {
    var o = JSON.parse('{"a": 1, "3000000000": 2, "b": 3, "4294967294": 4}');
    assertEq(Object.keys(o).join(), "3000000000,4294967294,a,b");
    assertEq(o[3000000000], 2);
    assertEq(o[4294967294], 4);
    assertEq(Object.getOwnPropertyDescriptor(o, 3000000000).writable, true);

    var dup = JSON.parse('{"3000000000": 1, "x": 2, "3000000000": 3}');
    assertEq(Object.keys(dup).join(), "3000000000,x");
    assertEq(dup[3000000000], 3);

    // Not an index (2^32 - 1).
    var notIndex = JSON.parse('{"4294967295": 1, "y": 2}');
    assertEq(Object.keys(notIndex).join(), "4294967295,y");
  }
}
testJSON();

function testValuesEntries() {
  var o = {a: 1};
  o[3000000000] = "large";
  o[100000] = "x";
  Object.defineProperty(o, 4294967294, {get() { return "getter"; },
                                        enumerable: true});
  Object.defineProperty(o, 200000, {value: "hidden", enumerable: false});
  for (var i = 0; i < 10; i++) {
    assertEq(Object.values(o).join(), "x,large,getter,1");
    assertEq(JSON.stringify(Object.entries(o)),
             '[["100000","x"],["3000000000","large"],["4294967294","getter"],["a",1]]');
  }
}
testValuesEntries();
