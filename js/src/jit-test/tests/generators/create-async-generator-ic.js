// |jit-test| --fast-warmup; --no-threads

const AsyncGeneratorPrototype =
  Object.getPrototypeOf(async function* () {}).prototype;

function makeClosure() {
  return async function* (x) {
    yield x;
    return x + 1;
  };
}

async function* simpleGen(x) {
  yield x * 2;
  yield x * 2 + 1;
}

async function* manyLocalsGen(x) {
  let a0 = x, a1 = x + 1, a2 = x + 2, a3 = x + 3, a4 = x + 4, a5 = x + 5;
  let a6 = x + 6, a7 = x + 7, a8 = x + 8, a9 = x + 9, a10 = x + 10;
  yield a0 + a1 + a2 + a3 + a4 + a5;
  yield a6 + a7 + a8 + a9 + a10;
}

let results = [];
function expect(promise, value) {
  assertEq(promise instanceof Promise, true);
  promise.then(v => results.push(["fulfilled", v, "fulfilled", value]),
               e => results.push(["rejected", e, "fulfilled", value]));
}

for (let i = 0; i < 200; i++) {
  // Every async generator closure has its own prototype object.
  const closure = makeClosure();
  const gen = closure(i);
  assertEq(Object.getPrototypeOf(gen), closure.prototype);
  expect(gen.next().then(r => r.value), i);
  expect(gen.next().then(r => r.value), i + 1);
  expect(gen.next().then(r => r.done), true);

  // Replacing the prototype.
  if (i === 100) {
    simpleGen.prototype = Object.create(AsyncGeneratorPrototype);
  }
  if (i === 150) {
    simpleGen.prototype = 1;
  }
  const s = simpleGen(i);
  if (i >= 150) {
    assertEq(Object.getPrototypeOf(s), AsyncGeneratorPrototype);
  } else {
    assertEq(Object.getPrototypeOf(s), simpleGen.prototype);
  }
  if (i % 50 === 0) {
    gc();
  }
  expect(s.next().then(r => r.value), i * 2);
  expect(s.next().then(r => r.value), i * 2 + 1);

  // Returning from a generator that hasn't started.
  expect(simpleGen(i).return(i).then(r => r.value), i);

  // Minor GCs while suspended, with every local in the stack storage.
  const lg = manyLocalsGen(i);
  minorgc();
  expect(lg.next().then(r => r.value), 6 * i + 15);
  minorgc();
  expect(lg.next().then(r => r.value), 5 * i + 40);

  drainJobQueue();
}

assertEq(results.length, 200 * 8);
for (let [actualState, actual, expectedState, expected] of results) {
  assertEq(actualState, expectedState);
  assertEq(actual, expected);
}
