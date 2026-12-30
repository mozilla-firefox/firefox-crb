/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * The values the sweep collapses into a representative (README.md, "The sweep
 * and its representatives"), each checked on its own, so a representative
 * cannot silently stop being representative.
 */

/* import-globals-from head_extra_cases.js */

"use strict";

Services.scriptloader.loadSubScript(CANVAS_ROOT + "head_extra_cases.js", this);

requestLongerTimeout(10);

const FAMILIES_2D = [{ sink: "getImageData-full" }, { sink: "toDataURL" }];
const DURING_LOAD_PAGE = CANVAS_BASE + "file_canvas_during_load.html";

add_task(async function test_holders() {
  const cases = crossCases(
    ["randomization"],
    [
      "element-detached",
      "element-removed",
      "element-shadow-root",
      "element-foreign-object",
    ].flatMap(holder => FAMILIES_2D.map(f => ({ ...f, holder })))
  );
  await runAndCheckCases(cases);
});

add_task(async function test_options() {
  const cases = crossCases(
    ["randomization"],
    [
      ...["desynchronized", "display-p3"].flatMap(options =>
        FAMILIES_2D.map(f => ({ ...f, options }))
      ),
      { context: "webgl", options: "antialias-false", sink: "readPixels-full" },
      { context: "webgl", options: "antialias-false", sink: "toDataURL" },
    ]
  );
  await runAndCheckCases(cases);
});

add_task(async function test_sinks() {
  const cases = crossCases(
    ["randomization"],
    ["createPattern-getImageData", "createImageBitmap-getImageData"].map(
      sink => ({ sink })
    )
  );
  await runAndCheckCases(cases);
});

add_task(async function test_encodings() {
  const encodings = [
    "png-explicit",
    "jpeg-quality-1",
    "webp",
    "bmp",
    "ico",
    "unsupported",
  ];
  const cases = crossCases(
    ["efficient", "randomization"],
    encodings.flatMap(encoding => [
      { sink: "toDataURL", encoding },
      { holder: "offscreen", sink: "convertToBlob", encoding },
    ])
  );
  await runAndCheckCases(cases);
});

add_task(async function test_contents() {
  const cases = crossCases(
    ["randomization"],
    ["solid", "one-row"].flatMap(content =>
      FAMILIES_2D.map(f => ({ ...f, content }))
    )
  );
  await runAndCheckCases(cases);
});

add_task(async function test_during_load() {
  const cases = crossCases(
    ["efficient", "randomization"],
    FAMILIES_2D.map(f => ({ ...f, timing: "during-load" }))
  );
  const shapes = [...new Map(cases.map(c => [caseShape(c), c])).values()];
  const url =
    DURING_LOAD_PAGE + "?" + encodeURIComponent(JSON.stringify(shapes));
  await runAndCheckCases(cases, {
    openHost: mode => openCanvasHost({ mode, url }),
    async runIn(browsingContext, group) {
      const { readyState, results } = JSON.parse(
        await SpecialPowers.spawn(
          browsingContext,
          [],
          () => content.wrappedJSObject.duringLoad
        )
      );
      is(readyState, "loading", "extractions ran while the page was loading");
      return group.map(
        c => results[shapes.findIndex(s => caseShape(s) == caseShape(c))]
      );
    },
  });
});

add_task(async function test_user_gesture() {
  const cases = crossCases(
    ["efficient", "randomization"],
    FAMILIES_2D.map(f => ({ ...f, timing: "user-gesture" }))
  );
  await runAndCheckCases(cases, {
    async runIn(browsingContext, group) {
      await injectExtraLibraries(browsingContext);
      await SpecialPowers.spawn(
        browsingContext,
        [JSON.stringify(group), CANVAS_BASE],
        (casesJSON, base) =>
          content.wrappedJSObject.CanvasExtraCases.armGesture(casesJSON, base)
      );
      await BrowserTestUtils.synthesizeMouseAtCenter(
        "#canvas-extra-gesture",
        {},
        browsingContext
      );
      const { active, results } = JSON.parse(
        await SpecialPowers.spawn(browsingContext, [], () =>
          content.wrappedJSObject.CanvasExtraCases.gestureResult()
        )
      );
      ok(active, "extractions ran with transient user activation");
      return results;
    },
  });
});
