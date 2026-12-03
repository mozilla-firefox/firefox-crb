// |reftest| shell-option(--enable-json-parse-options) skip-if(!xulRuntime.shell)

var proto = Object.getPrototypeOf;

(function checkFreeze() {
    var r = JSON.parse('{"a":[1,{"b":2}],"c":{}}', {freeze: true});
    assertEq(Object.isFrozen(r), true);
    assertEq(Object.isFrozen(r.a), true);
    assertEq(Object.isFrozen(r.a[1]), true);
    assertEq(Object.isFrozen(r.c), true);
    assertEq(proto(r), null);
    assertEq(proto(r.a[1]), null);
    assertEq(proto(r.c), null);
    assertEq(proto(r.a), Array.prototype);
    assertEq(Object.getOwnPropertyDescriptor(r.a, "length").writable, false);
    assertEq(Object.isFrozen(JSON.parse("[]", {freeze: true})), true);
    assertEq(Object.isFrozen(JSON.parse("{}", {freeze: true})), true);
})();

(function checkPreferNullPrototype() {
    var r = JSON.parse('{"a":{}}', {freeze: true, preferNullPrototype: false});
    assertEq(Object.isFrozen(r), true);
    assertEq(Object.isFrozen(r.a), true);
    assertEq(proto(r), Object.prototype);
    assertEq(proto(r.a), Object.prototype);

    r = JSON.parse('{"a":{}}', {preferNullPrototype: true});
    assertEq(Object.isFrozen(r), false);
    assertEq(proto(r), null);
    assertEq(proto(r.a), null);

    r = JSON.parse('{"a":{}}', {});
    assertEq(Object.isFrozen(r), false);
    assertEq(proto(r), Object.prototype);

    r = JSON.parse('{"a":{}}', {freeze: false});
    assertEq(Object.isFrozen(r), false);
    assertEq(proto(r), Object.prototype);
})();

(function checkKeys() {
    var r = JSON.parse('{"__proto__":1,"a":1,"a":2,"0":3}', {freeze: true});
    assertEq(Object.getOwnPropertyDescriptor(r, "__proto__").value, 1);
    assertEq(r.a, 2);
    assertEq(r[0], 3);
    assertEq(Object.isFrozen(r), true);
    assertEq(proto(r), null);

    r = JSON.parse('{"__proto__":{"x":1}}', {preferNullPrototype: true});
    assertEq(proto(r), null);
    assertEq(Object.hasOwn(r, "__proto__"), true);
})();

(function checkDictionaryModeObject() {
    // enough properties to put the object in dictionary mode
    var o = {};
    for (var i = 0; i < 2000; i++) {
        o["k" + i] = i;
    }
    var r = JSON.parse(JSON.stringify(o), {freeze: true});
    assertEq(Object.isFrozen(r), true);
    assertEq(r.k1999, 1999);
    assertEq(proto(r), null);
})();

(function checkShapeCache() {
    // objects with the same keys share a cached shape, which must not be
    // reused across different prototypes
    for (var i = 0; i < 4; i++) {
        assertEq(proto(JSON.parse('{"a":1,"b":2}')), Object.prototype);
        assertEq(proto(JSON.parse('{"a":1,"b":2}', {preferNullPrototype: true})), null);
        assertEq(proto(JSON.parse('{"a":1,"b":2}', {freeze: true})), null);
        assertEq(proto(JSON.parse('{"a":1,"b":2}', {})), Object.prototype);
    }
})();

(function checkPrimitiveRoots() {
    assertEq(JSON.parse("1", {freeze: true}), 1);
    assertEq(JSON.parse('"s"', {freeze: true}), "s");
    assertEq(JSON.parse("null", {freeze: true}), null);
})();

(function checkInvalidOptionValues() {
    var bad = ["true", 1, null, {}, Symbol()];
    for (var i = 0; i < bad.length; i++) {
        var v = bad[i];
        assertThrowsInstanceOf(() => JSON.parse("{}", {freeze: v}), TypeError);
        assertThrowsInstanceOf(() => JSON.parse("{}", {preferNullPrototype: v}), TypeError);
    }
    assertEq(proto(JSON.parse("{}", {freeze: undefined})), Object.prototype);
    assertEq(proto(JSON.parse("{}", {preferNullPrototype: undefined})), Object.prototype);
})();

(function checkOrderOfSideEffects() {
    var log = [];
    var options = {
        get freeze() { log.push("freeze"); return false; },
        get preferNullPrototype() { log.push("preferNullPrototype"); return false; },
    };
    var text = {toString() { log.push("toString"); return "{}"; }};
    JSON.parse(text, options);
    assertEq(log.join(), "toString,freeze,preferNullPrototype");

    log = [];
    options = {
        get freeze() { log.push("freeze"); return "bad"; },
        get preferNullPrototype() { log.push("preferNullPrototype"); return true; },
    };
    assertThrowsInstanceOf(() => JSON.parse("{}", options), TypeError);
    assertEq(log.join(), "freeze");
})();

(function checkGCDuringOptionsRead() {
    // a GC during the options read must not invalidate the text being parsed
    var options = {
        get freeze() { gc(); return true; },
    };
    var r = JSON.parse('{"a":[1,2,{"b":"c"}]}', options);
    assertEq(r.a[2].b, "c");
    assertEq(Object.isFrozen(r.a[2]), true);
})();

(function checkReviverTakesPrecedence() {
    // a callable second argument is a reviver, so its properties are never read
    var read = false;
    var fn = function(k, v) { return v; };
    Object.defineProperty(fn, "freeze", {get() { read = true; return true; }});
    var r = JSON.parse('{"a":1}', fn);
    assertEq(read, false);
    assertEq(Object.isFrozen(r), false);
    assertEq(proto(r), Object.prototype);

    var p = new Proxy(function() {}, {
        get() { read = true; return true; },
    });
    JSON.parse("{}", p);
    assertEq(read, false);
})();

(function checkNonObjectSecondArgument() {
    var values = [undefined, null, 1, "x", true];
    for (var i = 0; i < values.length; i++) {
        assertEq(proto(JSON.parse("{}", values[i])), Object.prototype);
    }
})();

if (typeof reportCompare == 'function')
    reportCompare(0, 0);
