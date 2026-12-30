/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Compares the results of a case with the unprotected original and checks
 * them against the expected outcome. See README.md, "What a case checks".
 */

/* import-globals-from canvas_dimensions.js */

"use strict";

// Randomization XORs bit 0 or bit 1 of a few bytes, possibly twice.
const MAX_NOISE = 3;

function base64ToBytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    out[i] = s.charCodeAt(i);
  }
  return out;
}

function dataURLBytes(dataURL) {
  return base64ToBytes(dataURL.slice(dataURL.indexOf(",") + 1));
}

function isLosslessEncoding(c) {
  return ["png", "png-explicit", "bmp", "ico", "unsupported"].includes(
    c.encoding
  );
}

function hasRandomizationChunk(dataURL) {
  const bytes = dataURLBytes(dataURL);
  // A PNG chunk type follows its 4-byte length, after the 8-byte signature.
  for (let i = 8; i + 8 <= bytes.length; ) {
    const length =
      ((bytes[i] << 24) |
        (bytes[i + 1] << 16) |
        (bytes[i + 2] << 8) |
        bytes[i + 3]) >>>
      0;
    const type = String.fromCharCode(...bytes.subarray(i + 4, i + 8));
    if (type == "deBG") {
      return true;
    }
    i += 12 + length;
  }
  return false;
}

// Decodes an encoded image in the chrome document, whose principal is exempt
// from randomization, so decoding adds no noise of its own.
async function decodeImage(dataURL) {
  const img = new window.Image();
  img.src = dataURL;
  await img.decode();
  const canvas = document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "canvas"
  );
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}

/**
 * Whether `actual` differs from `original` only by randomization noise:
 * every byte within MAX_NOISE, alpha untouched where the layout has it, and
 * at least one byte changed. Returns a description of the first violation,
 * or null.
 */
function noiseViolation(actual, original, layout) {
  if (actual.length != original.length) {
    return `length ${actual.length} instead of ${original.length}`;
  }
  const alphaChecked = layout == "rgba" || layout == "bgra";
  let changed = 0;
  for (let i = 0; i < actual.length; i++) {
    const diff = Math.abs(actual[i] - original[i]);
    if (!diff) {
      continue;
    }
    changed++;
    if (alphaChecked && i % 4 == 3) {
      return `alpha changed at byte ${i} (${original[i]} -> ${actual[i]})`;
    }
    // Noise is added to premultiplied pixels, so un-premultiplying a
    // translucent pixel scales it by 255 / alpha.
    const alpha = alphaChecked ? original[i - (i % 4) + 3] : 255;
    const bound =
      alpha && alpha < 255 ? Math.ceil((MAX_NOISE * 255) / alpha) : MAX_NOISE;
    if (diff > bound) {
      return `byte ${i} changed by ${diff} (${original[i]} -> ${actual[i]})`;
    }
  }
  return changed ? null : "no byte changed";
}

function regionOf(full, width, region) {
  const out = new Uint8Array(region.width * region.height * 4);
  for (let y = 0; y < region.height; y++) {
    const start = ((region.y + y) * width + region.x) * 4;
    out.set(
      full.subarray(start, start + region.width * 4),
      y * region.width * 4
    );
  }
  return out;
}

function bytesEqual(a, b) {
  return a.length == b.length && a.every((v, i) => v == b[i]);
}

/**
 * Checks one case. Returns "checked", or "unsupported" if the API is not
 * available here.
 */
async function checkCase(c, outcome, original) {
  try {
    return await checkCaseInner(c, outcome, original);
  } catch (e) {
    ok(
      false,
      `${CanvasDimensions.caseName(c)}: could not check the result: ${e}`
    );
    return "checked";
  }
}

async function checkCaseInner(c, outcome, original) {
  const name = CanvasDimensions.caseName(c);
  const expected = CanvasDimensions.expectedOutcome(c);

  if (outcome.unsupported || (original && original.unsupported)) {
    todo(
      false,
      `${name}: not supported here (${outcome.unsupported || original.unsupported})`
    );
    return "unsupported";
  }
  if (expected == "error") {
    ok(!!outcome.error, `${name}: extraction throws (${outcome.error})`);
    return "checked";
  }
  if (outcome.error || !original || original.error) {
    const error = outcome.error || (original ? original.error : "no original");
    ok(false, `${name}: extraction failed: ${error}`);
    return "checked";
  }

  const [first, second] = outcome.results;
  const base = original.results[0];

  if (first.type == "boolean") {
    is(first.data, base.data, `${name}: same hit test answers`);
    return "checked";
  }

  if (first.type == "encoded") {
    is(first.data, second.data, `${name}: two encodings are identical`);
    if (expected == "exact") {
      is(first.data, base.data, `${name}: encoding is unchanged`);
      return "checked";
    }
    if (expected == "png-marker") {
      ok(
        hasRandomizationChunk(first.data),
        `${name}: PNG has a randomization chunk`
      );
      ok(
        bytesEqual(await decodeImage(first.data), await decodeImage(base.data)),
        `${name}: decoded pixels are unchanged`
      );
      return "checked";
    }
    // Noise.
    if (isLosslessEncoding(c)) {
      const violation = noiseViolation(
        await decodeImage(first.data),
        await decodeImage(base.data),
        "rgba"
      );
      ok(
        !violation,
        `${name}: decoded pixels carry randomization noise${violation ? ": " + violation : ""}`
      );
    } else {
      isnot(
        first.data,
        base.data,
        `${name}: lossy encoding of a randomized canvas differs`
      );
    }
    return "checked";
  }

  // Pixels or bytes.
  is(first.data, second.data, `${name}: two reads are identical`);
  if (expected == "exact" || expected == "png-marker") {
    is(first.data, base.data, `${name}: pixels are unchanged`);
    return "checked";
  }
  const actual = base64ToBytes(first.data);
  const violation = noiseViolation(
    actual,
    base64ToBytes(base.data),
    first.layout
  );
  ok(
    !violation,
    `${name}: pixels carry randomization noise${violation ? ": " + violation : ""}`
  );
  if (first.region) {
    const fromFull = regionOf(
      base64ToBytes(first.full),
      CanvasCaseRunnerSize(c)[0],
      first.region
    );
    ok(
      bytesEqual(actual, fromFull),
      `${name}: region matches the same region of a full read`
    );
  }
  return "checked";
}

// Canvas width of a case, mirroring CanvasCaseRunner.sizeOf in canvas_cases.js.
function CanvasCaseRunnerSize(c) {
  return (
    {
      "one-row": [32, 1],
      small: [20, 20],
      oversized: [2100, 1100],
      "zero-size": [0, 16],
    }[c.content] || [32, 32]
  );
}
