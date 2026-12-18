// When eval or Function code calls eval or Function again, creating a chain of
// sources, the newer sources must not keep all older ones alive.

gczeal(0);

var g = newGlobal({newCompartment: true});
var dbg = new Debugger(g);

const N = 50;

function countIntroducedSources() {
  return dbg.findSources().filter(s => s.introductionFilename !== undefined).length;
}

function test(makeSrc) {
  g.makeSrc = makeSrc;
  g.eval(makeSrc(0));
  for (var i = 0; i < N; i++) {
    g.step();
  }
  assertEq(countIntroducedSources() >= N, true);
  gc();
  var count = countIntroducedSources();
  assertEq(count >= 1, true);
  assertEq(count < 5, true);
  g.step = null;
  gc();
}

// A pure direct eval chain isn't tested: each step closure captures the
// environment of the previous step's call, which keeps all previous sources
// alive.
test(i => `globalThis.step = function() { (0, eval)(makeSrc(${i + 1})); };`);
test(i => `globalThis.step = function() { Function(makeSrc(${i + 1}))(); };`);
test(i => i % 2
  ? `globalThis.step = function() { eval(makeSrc(${i + 1})); };`
  : `globalThis.step = function() { Function(makeSrc(${i + 1}))(); };`);
