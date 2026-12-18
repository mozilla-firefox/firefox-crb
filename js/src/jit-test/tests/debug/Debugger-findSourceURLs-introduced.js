// findSourceURLs shouldn't return URLs of sources introduced by eval or the
// Function constructor, even if the caller is in another compartment.

// Shrinking GCs purge the remembered URLs.
gczeal(0);

let g = newGlobal({newCompartment: true});
let g2 = newGlobal({newCompartment: true});
g2.g = g;
g.evaluate(`
  eval("1");
  (0, eval)("2");
  Function("3");
`, {fileName: "foo.js"});
g2.evaluate(`g.eval("4"); g.Function("5");`, {fileName: "bar.js"});
["6"].map(g.eval);
g.evaluate(`Function("8");`, {fileName: null});
g.evaluate("7", {fileName: "baz.js"});

let dbg = new Debugger(g);
assertEq(JSON.stringify(dbg.findSourceURLs()), `["foo.js","baz.js"]`);
