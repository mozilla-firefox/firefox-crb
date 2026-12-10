// Adding, shadowing and removing index properties above INT32_MAX on
// prototypes.

function get(o) { return o["3000000000"]; }
function getInt(o) { return o[3000000000]; }
function has(o) { return "3000000000" in o; }

var protoProto = {a: 1};
var proto = Object.create(protoProto);
var obj = Object.create(proto);

function check(expected) {
  for (var i = 0; i < 200; i++) {
    assertEq(get(obj), expected);
    assertEq(getInt(obj), expected);
    assertEq(has(obj), expected !== undefined);
  }
}

check(undefined);
protoProto["3000000000"] = 1;
check(1);
proto["3000000000"] = 2;
check(2);
obj["3000000000"] = 3;
check(3);
Object.defineProperty(proto, "3000000000", {get() { return 4; }, configurable: true});
check(3);
delete obj["3000000000"];
check(4);
delete proto["3000000000"];
check(1);
Object.defineProperty(protoProto, "3000000000", {value: 5, writable: false, configurable: true});
check(5);
delete protoProto["3000000000"];
check(undefined);
