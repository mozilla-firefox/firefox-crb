// Test coverage for the remoteObjectProxy() and remapRemoteWindowProxies()
// shell functions, which exercise js::RemapRemoteWindowProxies.

load(libdir + "asserts.js");

const thisGlobal = this;

function testRemoteObjectProxyBasics() {
    let proxy = remoteObjectProxy();
    assertEq(typeof proxy, "object");
    assertEq(isProxy(proxy), true);
    assertEq(objectGlobal(proxy), thisGlobal);

    // A fresh remote object proxy is recognized as such, and isn't a CCW or
    // a dead proxy object.
    assertEq(isRemoteObjectProxy(proxy), true);
    assertEq(isCCW(proxy), false);
    assertEq(isDeadProxyObject(proxy), false);

    // Ordinary objects, and non-objects, are not remote object proxies.
    assertEq(isRemoteObjectProxy({}), false);
    assertEq(isRemoteObjectProxy(1), false);
    assertEq(isRemoteObjectProxy(null), false);
}
testRemoteObjectProxyBasics();

// With no remote proxies, the target is returned unchanged and still works
// as a normal proxy.
function testEmpty() {
    let target = transplantableObject().object;

    let result = remapRemoteWindowProxies(target, []);

    assertEq(result, target);
    assertEq(isProxy(target), true);
}
testEmpty();

// A remote proxy living in a different compartment than |target| gets
// remapped into a cross-compartment wrapper pointing at |target|. It's a
// live CCW, not a dead proxy object: unlike the same-compartment case below,
// nothing here needs to be discarded.
function testDifferentCompartment() {
    let other = newGlobal({newCompartment: true});
    other.eval("var proxy = remoteObjectProxy();");
    assertEq(other.eval("isRemoteObjectProxy(proxy)"), true);
    assertEq(other.eval("isCCW(proxy)"), false);
    assertEq(other.eval("isDeadProxyObject(proxy)"), false);

    let target = transplantableObject().object;
    let result = remapRemoteWindowProxies(target, [other]);
    assertEq(result, target);

    assertEq(other.eval("isRemoteObjectProxy(proxy)"), false);
    assertEq(other.eval("isCCW(proxy)"), true);
    assertEq(other.eval("isDeadProxyObject(proxy)"), false);
}
testDifferentCompartment();

// A remote proxy in the same compartment as |target| is swapped into
// |target|'s place: the returned object is the (former) proxy. It takes over
// |target|'s expando state, and the original |target| object becomes a dead
// proxy object (since anything that referenced it as the remote proxy should
// now be using the returned object instead).
function testSameCompartment() {
    let target = transplantableObject().object;
    target.foo = "hello";

    let sameCompartmentProxy = remoteObjectProxy();
    assertEq(isRemoteObjectProxy(sameCompartmentProxy), true);
    assertEq(isDeadProxyObject(sameCompartmentProxy), false);

    let result = remapRemoteWindowProxies(target, [{proxy: sameCompartmentProxy}]);

    assertEq(result, sameCompartmentProxy);
    assertEq(result !== target, true);
    assertEq(isProxy(result), true);

    // The swapped-in object (target) is not a remote object proxy, a CCW, or a
    // dead proxy object: it now behaves like |target| did.
    assertEq(isRemoteObjectProxy(result), false);
    assertEq(isCCW(result), false);
    assertEq(isDeadProxyObject(result), false);
    assertEq(result.foo, "hello");

    // The original |target| object is a dead proxy object.
    assertEq(isRemoteObjectProxy(target), false);
    assertEq(isCCW(target), false);
    assertEq(isDeadProxyObject(target), true);
    assertThrowsInstanceOf(() => target.foo, TypeError);
}
testSameCompartment();

// Several remote proxies, each in its own compartment, can be remapped in a
// single call; each of them ends up forwarding to the same |target|.
function testMultipleCompartments() {
    let other1 = newGlobal({newCompartment: true});
    let other2 = newGlobal({newCompartment: true});
    other1.eval("var proxy = remoteObjectProxy();");
    other2.eval("var proxy = remoteObjectProxy();");

    let target = transplantableObject().object;
    let result = remapRemoteWindowProxies(target, [other1, other2]);
    assertEq(result, target);

    for (let other of [other1, other2]) {
        assertEq(other.eval("isRemoteObjectProxy(proxy)"), false);
        assertEq(other.eval("isCCW(proxy)"), true);
        assertEq(other.eval("isDeadProxyObject(proxy)"), false);
    }

    target.foo = "hello";
    assertEq(other1.eval("proxy.foo"), "hello");
    assertEq(other2.eval("proxy.foo"), "hello");
}
testMultipleCompartments();

// When remapping a mix of a same-compartment proxy and other-compartment
// proxies the same-compartment proxy is returned, and the other-compartment
// proxy ends up forwarding to the surviving identity.
function testMixedCompartments() {
    let other = newGlobal({newCompartment: true});
    other.eval("var proxy = remoteObjectProxy();");

    let target = transplantableObject().object;
    let sameCompartmentProxy = remoteObjectProxy();

    let result = remapRemoteWindowProxies(
        target, [other, {proxy: sameCompartmentProxy}]);
    assertEq(result, sameCompartmentProxy);
    assertEq(isDeadProxyObject(target), true);
    assertThrowsInstanceOf(() => target.foo, TypeError);

    assertEq(other.eval("isRemoteObjectProxy(proxy)"), false);
    assertEq(other.eval("isCCW(proxy)"), true);
    assertEq(other.eval("isDeadProxyObject(proxy)"), false);

    result.foo = "hello";
    assertEq(other.eval("proxy.foo"), "hello");
}
testMixedCompartments();

function testArgumentValidation() {
    let target = transplantableObject().object;
    let proxy = remoteObjectProxy();
    let holder = {proxy: proxy};

    // Wrong number of arguments.
    assertThrowsInstanceOf(() => remapRemoteWindowProxies(target), Error);
    assertThrowsInstanceOf(() => remapRemoteWindowProxies(target, [], {}), Error);

    // Both arguments must be objects.
    assertThrowsInstanceOf(() => remapRemoteWindowProxies(null, [holder]), Error);
    assertThrowsInstanceOf(() => remapRemoteWindowProxies(target, null), Error);

    // |target| must be an object returned by transplantableObject().
    assertThrowsInstanceOf(() => remapRemoteWindowProxies({}, [holder]), Error);
    assertThrowsInstanceOf(() => remapRemoteWindowProxies(proxy, [holder]), Error);

    // |holders| elements must be objects.
    assertThrowsInstanceOf(() => remapRemoteWindowProxies(target, [1]), Error);

    // Each holder's "proxy" property must be an object returned by
    // remoteObjectProxy().
    assertThrowsInstanceOf(() => remapRemoteWindowProxies(target, [{}]), Error);
    assertThrowsInstanceOf(() => remapRemoteWindowProxies(target, [target]), Error);
    assertThrowsInstanceOf(() => remapRemoteWindowProxies(target, [proxy]), Error);
    assertThrowsInstanceOf(
        () => remapRemoteWindowProxies(target, [{proxy: 1}]), Error);
}
testArgumentValidation();
