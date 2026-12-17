// |jit-test| --fast-warmup; --no-threads

// Objects created by JSOp::Generator must get allocation metadata once a
// metadata builder is enabled, even after the Generator IC attached a stub.

function* gen(x) {
  yield x;
}

let capture = [];
for (let i = 0; i <= 200; i++) {
  if (i === 100) {
    enableTrackAllocations();
  }

  capture[0] = gen(i);
  assertEq(getAllocationMetadata(capture[0]) !== null, i >= 100);
  assertEq(capture[0].next().value, i);
}
