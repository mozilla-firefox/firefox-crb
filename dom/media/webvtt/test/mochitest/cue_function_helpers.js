// Helpers for tests of ::cue() with a selector argument. The test page has a
// <style id="rules"> element for the rules of each task.

// The values that the rules set and the checks expect.
const DEFAULT_COLOR = "rgb(255, 255, 255)";
const DEFAULT_OPACITY = "1";
const COLOR_A = "rgb(1, 2, 3)";
const COLOR_B = "rgb(4, 5, 6)";
const COLOR_C = "rgb(7, 8, 9)";
const OPACITY = "0.5";
const OTHER_OPACITY = "0.25";

function setRules(text) {
  $("rules").textContent = text;
}

function nodesOf(cueBox) {
  const nodes = [];
  const walk = e => {
    for (const child of e.children) {
      nodes.push(child);
      walk(child);
    }
  };
  walk(cueBox);
  return nodes;
}

function nodeOf(cueBox) {
  return name => nodesOf(cueBox).find(e => e.localName == name);
}
