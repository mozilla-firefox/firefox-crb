// |jit-test| --fast-warmup; --no-threads; --async-stacks-capture-debuggee-only

// Objects created by JSOp::Generator must get allocation metadata once a
// metadata builder is enabled, even after the Generator IC attached a stub.

function* gen(x) {
  yield x;
}
async function* asyncGen(x) {
  yield x;
}
async function asyncFn(x) {
  return x;
}

let capture = [];
for (let i = 0; i <= 200; i++) {
  if (i === 100) {
    enableTrackAllocations();
  }

  capture[0] = gen(i);
  assertEq(getAllocationMetadata(capture[0]) !== null, i >= 100);
  assertEq(capture[0].next().value, i);

  capture[1] = asyncGen(i);
  assertEq(getAllocationMetadata(capture[1]) !== null, i >= 100);

  capture[2] = asyncFn(i);
  assertEq(getAllocationMetadata(capture[2]) !== null, i >= 100);
}
drainJobQueue();
