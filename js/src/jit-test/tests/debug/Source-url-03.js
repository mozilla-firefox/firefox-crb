// Source.prototype.url for Function and eval code when the caller has no
// filename. Unlike Function, eval currently uses the fixed filename "eval" when
// there's no introducer.

var g = newGlobal({newCompartment: true});
g.evaluate(`
  var f = Function("return 1;");
  var e = eval("(function() { return 2; })");
`, {fileName: null});

var dbg = new Debugger;
var gw = dbg.addDebuggee(g);

assertEq(gw.getOwnPropertyDescriptor("f").value.script.source.url,
         "<unknown> line 2 > Function");
assertEq(gw.getOwnPropertyDescriptor("e").value.script.source.url, "eval");
