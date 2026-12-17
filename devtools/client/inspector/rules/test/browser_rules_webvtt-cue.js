/* Any copyright is dedicated to the Public Domain.
 http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Test that the rule view shows the ::cue() rules that style a selected WebVTT
// cue node, only those, and shows their selectors as matched.

const TEST_URI = `
  <style>
    video::cue(b) { color: red; }
    audio::cue(b) { color: blue; }
    ::cue(i) { color: green; }
  </style>
  <video>
    <track kind="subtitles" srclang="en" default
           src="data:text/vtt,WEBVTT%0A%0A00:00.000 --> 00:10.000%0A<b>bold</b> <i>italic</i>">
  </video>
`;

add_task(async function () {
  await pushPref("devtools.inspector.showAllAnonymousContent", true);
  await addTab("data:text/html;charset=utf-8," + encodeURIComponent(TEST_URI));
  const { inspector, view } = await openRuleView();
  await SpecialPowers.spawn(gBrowser.selectedBrowser, [], async () => {
    const video = content.document.querySelector("video");
    const canvas = content.document.createElement("canvas");
    canvas.getContext("2d").fillRect(0, 0, 10, 10);
    video.srcObject = canvas.captureStream();
    video.muted = true;
    await video.play();
  });

  const b = await findCueNode(inspector, "b");
  ok(b, "found the b node of the cue");
  await selectNode(b, inspector);
  const rule = getRuleViewRule(view, "video::cue(b)");
  ok(rule, "video::cue(b) is shown");
  ok(
    rule.querySelector(".ruleview-selector.matched"),
    "video::cue(b) is shown as a matched selector"
  );
  ok(!getRuleViewRule(view, "audio::cue(b)"), "audio::cue(b) is not shown");
  ok(!getRuleViewRule(view, "::cue(i)"), "::cue(i) is not shown");
});

// Walks the anonymous children of the video until it finds a cue node with the
// given name.
async function findCueNode(inspector, name) {
  const { walker } = inspector.markup;
  const video = await getNodeFront("video", inspector);
  await waitFor(async () => {
    const { nodes } = await walker.children(video);
    return nodes.some(node => node.className == "caption-box");
  });
  const queue = [video];
  return waitFor(async () => {
    while (queue.length) {
      const node = queue.shift();
      if (node.nodeName.toLowerCase() == name) {
        return node;
      }
      const { nodes } = await walker.children(node);
      queue.push(...nodes);
    }
    queue.push(video);
    return null;
  });
}
