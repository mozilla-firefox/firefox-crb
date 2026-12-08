// |jit-test| skip-if: !getJitCompilerOptions()['ion.enable'] || !hasFunction["gczeal"]; --fast-warmup; --ion-offthread-compile=off; --ion-inlining=off
// gc() will discard Ion ICs unless we tell it to preserve code
gcPreserveCode();
// Compacting GC will discard Ion scripts, which this test needs
gczeal(0);

(function TestGuardProto() {
  print("Testing GuardProto");
  var isInIon = false;

  function t(obj, i) {
    obj[i] = "e";
  }

  function tierUpToIon(obj) {
    for (let j = 0; j < 5000; j++) {
      // randomness prevents t from being inlined at this callsite
      let arg = j % 2 == 0 ? 10000 : -3;
      t(obj, arg);
      isInIon = inIon();
    }
  }

  let wrProto;
  let wrObj;
  {
    let pObj = { pkey: "proto" };
    wrProto = new WeakRef(pObj);
    let oObj = { 1: "a", 2: "b", 3: "c" };
    wrObj = new WeakRef(oObj);
    Object.setPrototypeOf(oObj, pObj);
    oObj[10000] = "d"; // make sparse
    gc(); // tenure pObj and oObj

    tierUpToIon(oObj);
    assertEq(isInIon, true);
    gc();
    // oObj and pObj are strong refs, so our weak refs should still point to
    // live objects
    assertEq(wrObj.deref(), oObj);
    assertEq(wrProto.deref(), pObj);
  }
  drainJobQueue();
  gc();

  // oObj and pObj were the only strong refs and are out of scope now, so our
  // weak refs shouldn't point to objects
  assertEq(wrObj.deref(), undefined);
  assertEq(wrProto.deref(), undefined);
})();

// Ensure we create Ion ICs to cover IonCacheIRCompiler code paths.
setJitCompilerOption("ion.forceinlineCaches", 1);

(function TestGuardSpecificFunction() {
  print("Testing GuardSpecificFunction");
  var isInIon = false;

  function closeIter(o) {
    for (var x of o) {
      if (x == 2) {
        break;
      }
    }
  }

  function tierUpToIon(obj) {
    for (let j = 0; j < 5000; j++) {
      closeIter(obj);
      isInIon = inIon();
    }
  }

  let wrFcn;
  {
    const iterable = {
      iter : {
          i: 0,
          next() {
            return { value: this.i++, done: false }
          },
          return() {
            return { value: "return", done: true };
          }
        },
      [Symbol.iterator]() { this.iter.i = 0; return this.iter; }
    }
    wrFcn = new WeakRef(iterable.iter.return);

    tierUpToIon([]); // prevent closeIter from baking in pointers to iter fcns
    tierUpToIon(iterable);
    assertEq(isInIon, true);
    gc();

    // iterable is strong ref, so our weak ref should still point to a live object
    assertEq(wrFcn.deref(), iterable.iter.return);
  }
  drainJobQueue();
  gc();

  // iterable was the only strong ref and is out of scope now, so our
  // weak ref shouldn't point to anything
  assertEq(wrFcn.deref(), undefined);
})();

(function TestGuardHasGetterSetter() {
  print("Testing GuardHasGetterSetter");
  var isInIon = false;

  function targetFcn(obj) { obj.x = 2; }

  function tierUpToIon(setter) {
    // vary inputs so targetFcn's CacheIR goes megamorphic
    let inputs = [];
    for (var i = 0; i < 10; i++) {
      let obj = {["a" + i]: 0};
      Object.defineProperty(obj, "x", { set: setter });
      inputs.push(obj);
    }

    for (let j = 0; j < 2000; j++) {
      targetFcn(inputs[j % inputs.length]);
      isInIon = inIon();
    }
  }

  let wrFcn;
  {
    let setter = function (val) { this._x = val; }
    gc(); // tenure setter
    wrFcn = new WeakRef(setter);

    tierUpToIon(setter);
    assertEq(isInIon, true);
    gc();

    // setter is strong ref, so our weak ref should still point to a live object
    assertEq(wrFcn.deref(), setter);
  }
  drainJobQueue();
  gc();

  // setter was the only strong ref and is out of scope now, so our
  // weak ref shouldn't point to anything
  assertEq(wrFcn.deref(), undefined);
})();
