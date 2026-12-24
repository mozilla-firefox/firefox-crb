// |jit-test| --enable-regexp-global-mode-cache; skip-if: getBuildConfiguration("release_or_beta")

// Uncatchable exceptions don't run finally blocks, so terminating a global
// match or replace could leave the regexp global cache marked as in use.
// Test that the cache is available again once the outermost activation has
// exited.

const acquire = getSelfHostedValue("MaybeAcquireGlobalRegExpCache");
const release = getSelfHostedValue("RegExpReleaseGlobalCache");
const REGEXP_GLOBAL_FLAG = 0x02;

function cacheAvailable() {
  if (!acquire(REGEXP_GLOBAL_FLAG)) {
    return false;
  }
  release();
  return true;
}

var input = "ab ".repeat(5000);
var onCacheHeld;

// Keep requesting interrupts until one is handled while the cache is held.
setInterruptCallback(() => {
  if (cacheAvailable()) {
    interruptIf(true);
    return true;
  }
  return onCacheHeld();
});

function terminateWhileCacheHeld(code) {
  assertEq(cacheAvailable(), true);
  var terminations = 0;
  onCacheHeld = () => {
    terminations++;
    return false;
  };
  assertEq(evaluate(`interruptIf(true); ${code}; "finished"`,
                    { catchTermination: true }), "terminated");
  assertEq(terminations, 1);
  assertEq(cacheAvailable(), false);
}

// A script terminated while an outer match holds the cache must not release it.
function terminateNested() {
  assertEq(cacheAvailable(), true);
  var nested = 0;
  onCacheHeld = () => {
    nested++;
    onCacheHeld = () => false;
    assertEq(evaluate(`interruptIf(true); input.match(/\\w+/g); "finished"`,
                      { catchTermination: true }), "terminated");
    assertEq(cacheAvailable(), false);
    onCacheHeld = () => true;
    return true;
  };
  interruptIf(true);
  assertEq(input.match(/\w+/g).length, 5000);
  assertEq(nested, 1);
  assertEq(cacheAvailable(), true);
}

// Each job runs in its own outermost activation.
Promise.resolve()
  .then(() => terminateWhileCacheHeld("input.match(/\\w+/g)"))
  .then(() => terminateWhileCacheHeld("input.replace(/\\w+/g, 'x')"))
  .then(terminateNested)
  .then(() => {
    assertEq(cacheAvailable(), true);
    quit(0);
  })
  .catch(e => {
    printErr(`${e}\n${e.stack}`);
    quit(1);
  });
