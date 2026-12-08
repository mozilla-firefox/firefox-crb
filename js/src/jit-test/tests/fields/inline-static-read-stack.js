// |jit-test| --fast-warmup

// A static getter read by a field initializer runs in the constructor's frame,
// so there is no initializer frame between the getter and the constructor.

class A {
  static get g() {
    return new Error().stack;
  }
  y = A.g;
}

class Hidden {
  static get g() {
    return new Error().stack;
  }
  y = Hidden.g;
  constructor(Hidden) {}
}

function stackFrames(C) {
  return new C().y.split("\n").filter(Boolean);
}

for (let i = 0; i < 100; i++) {
  for (const C of [A, Hidden]) {
    const frames = stackFrames(C);
    assertEq(frames.length, 4);
    assertEq(frames[0].startsWith("get g@"), true);
    assertEq(frames[1].startsWith(C.name + "@"), true);
    assertEq(frames[2].startsWith("stackFrames@"), true);
  }
}
