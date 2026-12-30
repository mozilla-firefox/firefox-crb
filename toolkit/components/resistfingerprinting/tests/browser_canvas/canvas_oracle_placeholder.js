/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * The "placeholder" outcome, which canvas_oracle.js doesn't know: under full
 * RFP, an extraction without a canvas permission or user input returns
 * placeholder data instead of the pixels, 32 random bytes repeated over the
 * whole buffer (GeneratePlaceholderCanvasData.h), new for each extraction.
 */

/* import-globals-from canvas_dimensions.js */
/* import-globals-from canvas_oracle.js */

"use strict";

const PLACEHOLDER_PERIOD = 32;

function isPlaceholderData(bytes) {
  return (
    bytes.length >= 2 * PLACEHOLDER_PERIOD &&
    bytes.every((v, i) => v == bytes[i % PLACEHOLDER_PERIOD])
  );
}

async function resultBytes(result) {
  return result.type == "encoded"
    ? decodeImage(result.data)
    : base64ToBytes(result.data);
}

/**
 * checkCase, or for a case whose `expect` is "placeholder", a check that every
 * extraction returned placeholder data.
 */
async function checkCaseOrPlaceholder(c, outcome, original) {
  if (c.expect != "placeholder") {
    return checkCase(c, outcome, original);
  }
  const name = CanvasDimensions.caseName(c);
  if (outcome.unsupported || original?.unsupported) {
    todo(
      false,
      `${name}: not supported here (${outcome.unsupported || original.unsupported})`
    );
    return "unsupported";
  }
  if (outcome.error || !original || original.error) {
    const error = outcome.error || (original ? original.error : "no original");
    ok(false, `${name}: extraction failed: ${error}`);
    return "checked";
  }
  try {
    const base = await resultBytes(original.results[0]);
    for (const [i, r] of outcome.results.entries()) {
      const bytes = await resultBytes(r);
      ok(
        isPlaceholderData(bytes) && !bytesEqual(bytes, base),
        `${name}: extraction ${i + 1} returns placeholder data`
      );
    }
  } catch (e) {
    ok(false, `${name}: could not check the result: ${e}`);
  }
  return "checked";
}
