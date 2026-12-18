// Source.prototype.url and Script.prototype.url for Function and eval code when
// the caller doesn't have a filename. Unlike Function, eval currently uses the
// fixed filename "eval" when there's no introducer.

var g = newGlobal({newCompartment: true});
g.evaluate(`
  var f = Function("return 1;");
  var f2 = Function("return Function('return 3');")();
  var e = eval("(function() { return 2; })");
`, {fileName: null});

var dbg = new Debugger;
var gw = dbg.addDebuggee(g);

function script(name) {
  return gw.getOwnPropertyDescriptor(name).value.script;
}

assertEq(script("f").source.url, "<unknown> line 2 > Function");
assertEq(script("f").url, "<unknown>");

assertEq(script("f2").source.url,
         "<unknown> line 3 > Function line 3 > Function");
assertEq(script("f2").url, "<unknown>");

assertEq(script("e").source.url, "eval");
assertEq(script("e").url, "eval");
