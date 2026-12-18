// Dynamically generated sources should have their introduction filename set
// correctly.

var g = newGlobal({newCompartment: true});
var dbg = new Debugger;
var gDO = dbg.addDebuggee(g);
var log;

// Direct eval, while the frame is live.
dbg.onDebuggerStatement = function (frame) {
  log += 'd';
  var source = frame.script.source;
  var introducer = frame.older;
  assertEq(source.introductionFilename, introducer.script.url);
};
log = '';
g.eval('\n\neval("\\n\\ndebugger;");');
assertEq(log, 'd');

// Direct eval, after the frame has been popped.
var introducer, introduced;
dbg.onDebuggerStatement = function (frame) {
  log += 'de1';
  introducer = frame.script;
  dbg.onDebuggerStatement = function (frame) {
    log += 'de2';
    introduced = frame.script.source;
  };
};
log = '';
g.evaluate('debugger; eval("\\n\\ndebugger;");', { lineNumber: 1812 });
assertEq(log, 'de1de2');
assertEq(introduced.introductionFilename, introducer.url);
assertEq(introduced.url, introducer.url + " line 1812 > eval");

// Indirect eval, while the frame is live.
dbg.onDebuggerStatement = function (frame) {
  log += 'd';
  var source = frame.script.source;
  var introducer = frame.older;
  assertEq(source.introductionFilename, introducer.script.url);
};
log = '';
g.eval('\n\n(0,eval)("\\n\\ndebugger;");');
assertEq(log, 'd');

// Indirect eval, after the frame has been popped.
var introducer, introduced;
dbg.onDebuggerStatement = function (frame) {
  log += 'de1';
  introducer = frame.script;
  dbg.onDebuggerStatement = function (frame) {
    log += 'de2';
    introduced = frame.script.source;
  };
};
log = '';
g.evaluate('debugger; (0,eval)("\\n\\ndebugger;");', { lineNumber: 1066 });
assertEq(log, 'de1de2');
assertEq(introduced.introductionFilename, introducer.url);
assertEq(introduced.url, introducer.url + " line 1066 > eval");

// Function constructor.
dbg.onDebuggerStatement = function (frame) {
  log += 'o';
  var outerScript = frame.script;
  dbg.onDebuggerStatement = function (frame) {
    log += 'i';
    var source = frame.script.source;
    assertEq(source.introductionFilename, outerScript.url);
  };
};
log = '';
g.eval('\n\n\ndebugger; Function("debugger;")()');
assertEq(log, 'oi');

// Function constructor, after the the introduction call's frame has been
// popped.
var introducer;
dbg.onDebuggerStatement = function (frame) {
  log += 'F2';
  introducer = frame.script;
};
log = '';
var fDO = gDO.executeInGlobal('debugger; Function("origami;")', { lineNumber: 1685 }).return;
var source = fDO.script.source;
assertEq(log, 'F2');
assertEq(source.introductionFilename, introducer.url);
assertEq(source.url, introducer.url + " line 1685 > Function");

// If the introducer is in a different global from the script it introduced,
// we still record its filename.
dbg.onDebuggerStatement = function (frame) {
  log += 'x';
  var source = frame.script.source;
  assertEq(source.introductionFilename, "introducer.js");
};
log = '';
evaluate('g.eval("debugger;")', { fileName: "introducer.js" });
assertEq(log, 'x');

// If the code is introduced by a function that doesn't provide
// introduction information, that shouldn't be a problem.
dbg.onDebuggerStatement = function (frame) {
  log += 'x';
  var source = frame.script.source;
  assertEq(source.introductionFilename, undefined);
};
log = '';
g.eval('evaluate("debugger;", { lineNumber: 1729 });');
assertEq(log, 'x');

// For eval code introduced by eval code, the introduction filename is the
// filename of the outermost script.
dbg.onDebuggerStatement = function (frame) {
  log += 'n';
  assertEq(frame.script.source.introductionFilename, "nested.js");
};
log = '';
g.evaluate('eval("eval(\'debugger;\')");', { fileName: "nested.js" });
assertEq(log, 'n');
