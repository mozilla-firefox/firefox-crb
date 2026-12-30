/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Runs the canvas randomization sweep (browser_canvas/README.md) as a plain
 * mochitest, so that it also runs where browser-chrome tests don't, such as
 * GeckoView. Each configuration runs in a frame created after its prefs are
 * set, and cases whose API is not available here are left out.
 */

/* import-globals-from ../browser_canvas/canvas_dimensions.js */
/* import-globals-from ../browser_canvas/canvas_oracle.js */
/* globals decodeImage:writable */

"use strict";

const CANVAS_BASE = new URL(".", location.href).href;

const TARGET_OVERRIDES = {
  none: "-AllTargets",
  efficient: "-AllTargets,+EfficientCanvasRandomization",
  randomization: "-AllTargets,+CanvasRandomization",
  both: "-AllTargets,+EfficientCanvasRandomization,+CanvasRandomization",
};

function pushCanvasConfig(config) {
  return SpecialPowers.pushPrefEnv({
    set: [
      ["privacy.resistFingerprinting", false],
      ["privacy.resistFingerprinting.pbmode", false],
      ["privacy.baselineFingerprintingProtection", false],
      ["privacy.fingerprintingProtection", true],
      ["privacy.fingerprintingProtection.pbmode", true],
      ["privacy.fingerprintingProtection.overrides", TARGET_OVERRIDES[config]],
    ],
  });
}

async function openFrame() {
  const frame = document.createElement("iframe");
  frame.src = CANVAS_BASE + "file_canvas_host.html";
  const loaded = new Promise(resolve => (frame.onload = resolve));
  document.body.appendChild(frame);
  await loaded;
  return frame;
}

async function runCasesInFrame(frame, cases, chunk = 40) {
  const results = [];
  for (let i = 0; i < cases.length; i += chunk) {
    const json = await frame.contentWindow.CanvasCaseRunner.runInGlobal(
      cases.slice(i, i + chunk),
      CANVAS_BASE
    );
    results.push(...JSON.parse(json));
  }
  return results;
}

function caseShape(c) {
  return [
    c.document,
    c.global,
    c.holder,
    c.context,
    c.options,
    c.sink,
    c.encoding,
    c.content,
  ].join("|");
}

/**
 * Decodes a PNG (8-bit RGB or RGBA, not interlaced) to RGBA bytes without a
 * canvas, whose own readback would be subject to the configuration under
 * test.
 */
async function decodePNG(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width, height, colorType;
  const idat = [];
  for (let i = 8; i + 8 <= bytes.length; ) {
    const length = view.getUint32(i);
    const type = String.fromCharCode(...bytes.subarray(i + 4, i + 8));
    const data = bytes.subarray(i + 8, i + 8 + length);
    if (type == "IHDR") {
      width = view.getUint32(i + 8);
      height = view.getUint32(i + 12);
      if (data[8] != 8 || data[12] != 0) {
        throw new Error("Unsupported PNG bit depth or interlacing");
      }
      colorType = data[9];
    } else if (type == "IDAT") {
      idat.push(data);
    }
    i += 12 + length;
  }
  const channels = { 2: 3, 6: 4 }[colorType];
  if (!channels) {
    throw new Error("Unsupported PNG color type " + colorType);
  }
  const stream = new Blob(idat)
    .stream()
    .pipeThrough(new DecompressionStream("deflate"));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const stride = width * channels;
  const out = new Uint8Array(width * height * 4);
  let previous = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.slice(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? line[x - channels] : 0;
      const b = previous[x];
      const c = x >= channels ? previous[x - channels] : 0;
      let predictor = 0;
      if (filter == 1) {
        predictor = a;
      } else if (filter == 2) {
        predictor = b;
      } else if (filter == 3) {
        predictor = (a + b) >> 1;
      } else if (filter == 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        if (pa <= pb && pa <= pc) {
          predictor = a;
        } else if (pb <= pc) {
          predictor = b;
        } else {
          predictor = c;
        }
      }
      line[x] = (line[x] + predictor) & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      out.set(line.subarray(x * channels, x * channels + 3), o);
      out[o + 3] = channels == 4 ? line[x * channels + 3] : 255;
    }
    previous = line;
  }
  return out;
}

// Replaces the oracle's canvas-based decoder.
decodeImage = async dataURL => {
  const bytes = dataURLBytes(dataURL);
  if (!dataURL.startsWith("data:image/png")) {
    throw new Error("Only PNG can be decoded here");
  }
  return decodePNG(bytes);
};

/**
 * Runs the sweep for one global (and optionally one context): collects the
 * unprotected originals, leaves out cases whose API is unavailable here, and
 * checks the rest under each configuration of the sweep.
 */
// On Android, WebGPU is not supported and the element side of a canvas
// transferred to an OffscreenCanvas shows no frames. Under TSan, WebGPU is left
// out too: each instance loads the GPU driver again, and TSan aborts once it
// has tracked too many library loads.
const IS_ANDROID = navigator.userAgent.includes("Android");
const IS_TSAN = SpecialPowers.ChromeUtils.importESModule(
  "resource://gre/modules/AppConstants.sys.mjs"
).AppConstants.TSAN;
function supportedOnThisPlatform(c) {
  const usesWebGPU =
    c.context == "webgpu" || CanvasDimensions.SINKS[c.sink].family == "webgpu";
  if (IS_TSAN && usesWebGPU) {
    return false;
  }
  if (!IS_ANDROID) {
    return true;
  }
  return !usesWebGPU && c.holder != "element-transferred";
}

async function runPlainSweep({ global, context }) {
  let cases = [
    ...CanvasDimensions.sweepCases({
      globals: [global],
      contexts: context ? [context] : undefined,
    }),
  ].filter(supportedOnThisPlatform);

  await pushCanvasConfig("none");
  const shapes = new Map();
  for (const c of cases) {
    if (!shapes.has(caseShape(c))) {
      shapes.set(caseShape(c), { ...c, config: "none" });
    }
  }
  const shapeCases = [...shapes.values()];
  let originalResults;
  try {
    const frame = await openFrame();
    originalResults = await runCasesInFrame(frame, shapeCases);
    frame.remove();
  } finally {
    await SpecialPowers.popPrefEnv();
  }

  const originals = new Map();
  const unsupported = new Map();
  shapeCases.forEach((c, i) => {
    const result = originalResults[i];
    if (result.unsupported) {
      unsupported.set(
        result.unsupported,
        (unsupported.get(result.unsupported) || 0) + 1
      );
    }
    originals.set(caseShape(c), result);
  });
  for (const [reason, count] of unsupported) {
    info(`Leaving out ${count} case shapes: ${reason}`);
  }
  cases = cases.filter(c => !originals.get(caseShape(c)).unsupported);
  info(`${cases.length} cases for ${global}${context ? " / " + context : ""}`);
  if (!cases.length) {
    ok(true, `Nothing to test for ${global} / ${context} here`);
    return;
  }

  for (const config of CanvasDimensions.SWEEP.configs) {
    const configCases = cases.filter(c => c.config == config);
    await pushCanvasConfig(config);
    try {
      const frame = await openFrame();
      const results = await runCasesInFrame(frame, configCases);
      for (let i = 0; i < configCases.length; i++) {
        await checkCase(
          configCases[i],
          results[i],
          originals.get(caseShape(configCases[i]))
        );
      }
      frame.remove();
    } finally {
      await SpecialPowers.popPrefEnv();
    }
  }
}
