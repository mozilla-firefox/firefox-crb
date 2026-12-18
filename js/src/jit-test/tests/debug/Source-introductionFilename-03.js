// We record introduction filenames even if the introducer is in a different
// global from the introduced script.

var dbg = new Debugger;

var g1 = newGlobal({newCompartment: true});
g1.g1 = g1;
var g1DO = dbg.addDebuggee(g1);

var g2 = newGlobal({newCompartment: true});
g2.g1 = g1;

var log = '';
dbg.onDebuggerStatement = function (frame) {
  log += 'd';
  assertEq(frame.script.source.introductionFilename, "g2.js");
};

g2.evaluate('g1.eval("debugger;");', { fileName: "g2.js" });
assertEq(log, 'd');

// Just for sanity: when it's not cross-global, we do note the introducer.
log = '';
dbg.onDebuggerStatement = function (frame) {
  log += 'd';
  assertEq(frame.script.source.introductionFilename, "g1.js");
};
// Exactly as above, but with g1 instead of g2.
g1.evaluate('g1.eval("debugger;");', { fileName: "g1.js" });
assertEq(log, 'd');
