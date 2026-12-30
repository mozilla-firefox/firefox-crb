/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Timing and content (README.md, "Timing" and "Content") around the sweep's
 * defaults, in the 2d readback and encode families, plus WebGL readback for a
 * context loss.
 */

/* import-globals-from head_extra_cases.js */

"use strict";

Services.scriptloader.loadSubScript(CANVAS_ROOT + "head_extra_cases.js", this);

requestLongerTimeout(10);

const CONFIGS = ["efficient", "randomization"];
const FAMILIES_2D = [{ sink: "getImageData-full" }, { sink: "toDataURL" }];

// Checks that every extraction of a repeated case is identical, then runs
// the cases as runExtraCasesIn does.
async function runLifecycleCasesIn(browsingContext, cases) {
  const results = await runExtraCasesIn(browsingContext, cases);
  cases.forEach((c, i) => {
    const name = CanvasDimensions.caseName(c);
    const r = results[i];
    if (c.timing == "repeated" && r.results) {
      is(r.results.length, 5, `${name}: five extractions`);
      for (let n = 1; n < r.results.length; n++) {
        is(
          r.results[n].data,
          r.results[0].data,
          `${name}: extraction ${n + 1} is identical`
        );
      }
    }
    if (c.content == "write-only") {
      ok(
        r.error && r.error.startsWith("SecurityError"),
        `${name}: extraction throws a SecurityError (${r.error})`
      );
    }
  });
  return results;
}

add_task(async function test_timings() {
  const cases = [
    ...crossCases(
      CONFIGS,
      ["repeated", "after-resize"].flatMap(timing =>
        FAMILIES_2D.map(f => ({ ...f, timing }))
      )
    ),
    ...crossCases(CONFIGS, [
      {
        context: "webgl2",
        sink: "readPixels-full",
        timing: "after-context-restore",
      },
      { context: "webgl2", sink: "toDataURL", timing: "after-context-restore" },
    ]),
  ];
  await runAndCheckCases(cases, { runIn: runLifecycleCasesIn });
});

add_task(async function test_contents() {
  const contents = [
    "untouched",
    "known-text",
    "small",
    "large-key-input",
    "oversized",
    "translucent",
    "opaque",
    "zero-size",
    "same-origin-media",
    "write-only",
  ];
  const cases = crossCases(
    CONFIGS,
    contents.flatMap(content => FAMILIES_2D.map(f => ({ ...f, content })))
  );
  await runAndCheckCases(cases, { runIn: runLifecycleCasesIn });
});

add_task(async function test_siphash_key_path() {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["privacy.resistFingerprinting.randomization.canvas.use_siphash", true],
    ],
  });
  try {
    const cases = crossCases(
      ["randomization"],
      ["small", "large-key-input"].flatMap(content =>
        FAMILIES_2D.map(f => ({ ...f, content }))
      )
    );
    info("Key derivation through SipHash");
    await runAndCheckCases(cases, { runIn: runLifecycleCasesIn });
  } finally {
    await SpecialPowers.popPrefEnv();
  }
});
