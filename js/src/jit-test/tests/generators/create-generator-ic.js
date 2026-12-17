// |jit-test| --fast-warmup; --no-threads

const GeneratorPrototype = Object.getPrototypeOf(function* () {}).prototype;

function makeClosure() {
  return function* (x) {
    yield x;
    return x + 1;
  };
}

function* withArguments() {
  yield arguments.length;
  yield arguments[0];
}

// As many live locals as still fit in a stack storage array with fixed
// elements, so the stub allocates it.
function* manyLocals(x) {
  let a0 = x, a1 = x + 1, a2 = x + 2, a3 = x + 3, a4 = x + 4, a5 = x + 5;
  let a6 = x + 6, a7 = x + 7, a8 = x + 8, a9 = x + 9, a10 = x + 10;
  yield a0 + a1 + a2 + a3 + a4 + a5;
  yield a6 + a7 + a8 + a9 + a10;
}

function* simple(x) {
  let y = x * 2;
  yield y;
  yield y + 1;
}

for (let i = 0; i < 200; i++) {
  // Every closure has its own prototype object.
  const closure = makeClosure();
  const gen = closure(i);
  assertEq(Object.getPrototypeOf(gen), closure.prototype);
  assertEq(gen.next().value, i);
  assertEq(gen.next().value, i + 1);

  // Replacing the prototype.
  if (i === 100) {
    simple.prototype = Object.create(GeneratorPrototype);
  }
  if (i === 150) {
    simple.prototype = 1;
  }
  const s = simple(i);
  if (i >= 150) {
    assertEq(Object.getPrototypeOf(s), GeneratorPrototype);
  } else {
    assertEq(Object.getPrototypeOf(s), simple.prototype);
  }
  assertEq(s.next().value, i * 2);
  if (i % 50 === 0) {
    gc();
  }
  assertEq(s.next().value, i * 2 + 1);
  assertEq(s.next().done, true);

  const a = withArguments(i, 2);
  assertEq(a.next().value, 2);
  assertEq(a.next().value, i);

  const m = manyLocals(i);
  assertEq(m.next().value, 6 * i + 15);
  minorgc();
  assertEq(m.next().value, 5 * i + 40);

  // Self-hosted generators use the default prototype.
  const mapped = [i, i + 1].values().map(v => v * 3);
  assertEq(mapped.next().value, i * 3);
  assertEq(mapped.next().value, i * 3 + 3);
}

// Closures of one script that share a .prototype object can use the same stub,
// which must store each call's own callee and environment.
function makeSharedProtoClosure(value) {
  return function* () {
    yield value;
  };
}
const sharedValues = [{}, {}];
const sharedClosures = sharedValues.map(makeSharedProtoClosure);
const sharedProto = Object.create(GeneratorPrototype);
for (const f of sharedClosures) {
  f.prototype = sharedProto;
}
for (let i = 0; i < 200; i++) {
  const index = i & 1;
  const gen = sharedClosures[index]();
  assertEq(Object.getPrototypeOf(gen), sharedProto);
  assertEq(gen.next().value, sharedValues[index]);
  assertEq(gen.next().done, true);
}

// Generator creation in debuggee frames must notify the debugger, so that the
// generator's later resumptions reuse the same Debugger.Frame.
const g = newGlobal({newCompartment: true});
g.eval(`
  function* gen() {
    yield 1;
    yield 2;
  }
  function run() {
    const it = gen();
    it.next();
    it.next();
  }
  for (let i = 0; i < 200; i++) {
    run();
  }
`);
const dbg = Debugger(g);
let frames = [];
dbg.onEnterFrame = frame => {
  if (frame.callee && frame.callee.name === "gen") {
    frames.push(frame);
  }
};
g.run();
assertEq(frames.length, 3);
assertEq(frames[0], frames[1]);
assertEq(frames[1], frames[2]);
