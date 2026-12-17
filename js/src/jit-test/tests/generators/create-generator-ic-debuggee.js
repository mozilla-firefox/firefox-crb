// |jit-test| --fast-warmup; --no-threads

// Generators created in debuggee frames must be associated with the frame's
// Debugger.Frame, even when stubs were attached before debugging started.

var g = newGlobal({ newCompartment: true });
g.eval(`
  function* gen(x) {
    yield x;
    yield x + 1;
  }
  async function asyncFn(x) {
    await null;
    return x;
  }
  async function* asyncGen(x) {
    yield x;
  }
  function run(n) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const it = gen(i);
      sum += it.next().value + it.next().value;
      asyncFn(i);
      asyncGen(i).next();
    }
    return sum;
  }
`);

g.run(200);
drainJobQueue();

var dbg = new Debugger(g);
var entered = { gen: [], asyncFn: [], asyncGen: [] };
dbg.onEnterFrame = frame => {
  if (frame.type === "call" && frame.callee.name in entered) {
    entered[frame.callee.name].push(frame);
  }
};

g.run(1);
drainJobQueue();

for (const name of ["gen", "asyncFn", "asyncGen"]) {
  const frames = entered[name];
  assertEq(frames.length >= 2, true);
  for (const frame of frames) {
    assertEq(frame, frames[0]);
  }
}
