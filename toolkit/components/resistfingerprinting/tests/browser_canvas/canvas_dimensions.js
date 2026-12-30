/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * The dimensions of the canvas randomization test matrix, the rules for which
 * combinations exist, and the outcome each combination should have. README.md
 * explains where every dimension and rule comes from.
 *
 * Loaded into the chrome scope of the tests by head.js.
 */

/* exported CanvasDimensions */

const CanvasDimensions = (() => {
  const CONFIGS = ["none", "efficient", "randomization", "both"];

  const MODES = ["normal", "private", "container"];

  const ELEMENT_HOLDERS = [
    "element-attached",
    "element-detached",
    "element-removed",
    "element-adopted",
    "element-shadow-root",
    "element-foreign-object",
    "element-transferred",
  ];
  const OFFSCREEN_HOLDERS = [
    "offscreen",
    "offscreen-transferred",
    "offscreen-transferred-to-worker",
    "offscreen-posted-to-worker",
  ];
  const HOLDERS = [...ELEMENT_HOLDERS, ...OFFSCREEN_HOLDERS];

  const GLOBALS = [
    "window",
    "dedicated-worker",
    "nested-worker",
    "blob-worker",
    "data-worker",
    "shared-worker",
    "service-worker",
  ];
  const DEDICATED_WORKERS = [
    "dedicated-worker",
    "nested-worker",
    "blob-worker",
    "data-worker",
  ];
  const WORKERS = [...DEDICATED_WORKERS, "shared-worker", "service-worker"];

  const CONTEXTS = [
    "none",
    "2d",
    "webgl",
    "webgl2",
    "webgpu",
    "bitmaprenderer",
  ];

  const OPTIONS = {
    none: ["default"],
    "2d": [
      "default",
      "willReadFrequently",
      "alpha-false",
      "display-p3",
      "desynchronized",
    ],
    webgl: [
      "default",
      "preserveDrawingBuffer",
      "alpha-false",
      "premultipliedAlpha-false",
      "antialias-false",
    ],
    webgl2: [
      "default",
      "preserveDrawingBuffer",
      "alpha-false",
      "premultipliedAlpha-false",
      "antialias-false",
    ],
    webgpu: ["bgra8unorm-opaque", "bgra8unorm-premultiplied"],
    bitmaprenderer: ["default", "alpha-false"],
  };

  const ENCODINGS = [
    "png",
    "png-explicit",
    "jpeg",
    "jpeg-quality-1",
    "webp",
    "bmp",
    "ico",
    "unsupported",
  ];

  /**
   * Every way script can get a canvas's pixels, or information derived from
   * them. `contexts` lists the context types the sink needs ("all" for any),
   * `holders` whether it needs an element ("element") or an OffscreenCanvas
   * ("offscreen"), `globals` where its API is exposed, `family` groups sinks
   * that share an implementation, and `result` what the sink returns:
   *   "encoded" - an encoded image,
   *   "pixels"  - RGBA bytes, alpha last,
   *   "bytes"   - bytes of an unknown layout,
   *   "boolean" - a hit test answer.
   */
  const SINKS = {
    toDataURL: s("all", "element", ["window"], "encode", "encoded"),
    toBlob: s("all", "element", ["window"], "encode", "encoded"),
    convertToBlob: s("all", "offscreen", null, "encode", "encoded"),
    "offscreen-toBlob": s("all", "offscreen", null, "encode", "encoded"),
    "getImageData-full": s(["2d"], "any", null, "2d-readback", "pixels"),
    "getImageData-subrect": s(["2d"], "any", null, "2d-readback", "pixels"),
    "getImageData-out-of-bounds": s(
      ["2d"],
      "any",
      null,
      "2d-readback",
      "pixels"
    ),
    "getImageData-display-p3": s(["2d"], "any", null, "2d-readback", "pixels"),
    "putImageData-roundtrip": s(["2d"], "any", null, "2d-readback", "pixels"),
    "readPixels-full": s(
      ["webgl", "webgl2"],
      "any",
      null,
      "webgl-readback",
      "pixels"
    ),
    "readPixels-subrect": s(
      ["webgl", "webgl2"],
      "any",
      null,
      "webgl-readback",
      "pixels"
    ),
    "readPixels-other-format": s(
      ["webgl", "webgl2"],
      "any",
      null,
      "webgl-readback",
      "bytes"
    ),
    "readPixels-pack-buffer": s(
      ["webgl2"],
      "any",
      null,
      "webgl-readback",
      "bytes"
    ),
    "getBufferSubData-vertices": s(
      ["webgl2"],
      "any",
      null,
      "webgl-readback",
      "bytes"
    ),
    "copyTexImage2D-readPixels": s(
      ["webgl", "webgl2"],
      "any",
      null,
      "webgl-readback",
      "pixels"
    ),
    "drawImage-getImageData": s("all", "any", null, "launder", "pixels"),
    "createPattern-getImageData": s("all", "any", null, "launder", "pixels"),
    "createImageBitmap-getImageData": s(
      "all",
      "any",
      null,
      "launder",
      "pixels"
    ),
    "createImageBitmap-bitmaprenderer-encode": s(
      "all",
      "any",
      null,
      "encode",
      "encoded"
    ),
    "transferToImageBitmap-getImageData": s(
      "all",
      "offscreen",
      null,
      "launder",
      "pixels"
    ),
    "imagebitmap-posted-getImageData": s(
      "all",
      "any",
      null,
      "launder",
      "pixels"
    ),
    "texImage2D-readPixels": s("all", "any", null, "launder", "pixels"),
    "webgpu-copyExternalImageToTexture": s(
      "all",
      "any",
      null,
      "webgpu",
      "pixels"
    ),
    "videoframe-copyTo": s(
      "all",
      "any",
      ["window", ...DEDICATED_WORKERS],
      "videoframe",
      "pixels"
    ),
    "videoframe-drawImage": s(
      "all",
      "any",
      ["window", ...DEDICATED_WORKERS],
      "videoframe",
      "pixels"
    ),
    "captureStream-ImageCapture": s(
      "all",
      "element",
      ["window"],
      "capture",
      "encoded"
    ),
    "isPointInPath-current-path": s(
      ["2d"],
      "any",
      null,
      "point-in-path",
      "boolean"
    ),
    "isPointInPath-Path2D": s(["2d"], "any", null, "point-in-path", "boolean"),
  };

  function s(contexts, holders, globals, family, result) {
    return { contexts, holders, globals, family, result };
  }

  const FAMILIES = [...new Set(Object.values(SINKS).map(v => v.family))];

  const DOCUMENTS = [
    "top-level",
    "same-origin-frame",
    "same-site-frame",
    "cross-site-frame",
    "nested-cross-site-frame",
    "sandboxed-frame",
    "sandboxed-same-origin-frame",
    "csp-sandboxed-top-level",
    "srcdoc-frame",
    "initial-about-blank-frame",
    "about-blank-frame",
    "data-frame",
    "blob-frame",
    "javascript-url-frame",
    "document-open",
    "same-origin-popup",
    "about-blank-popup",
    "cross-site-popup",
    "popup-from-cross-site-frame",
    "blob-popup",
    "noopener-popup",
    "windowless-createHTMLDocument",
    "windowless-createDocument",
    "windowless-DOMParser-html",
    "windowless-DOMParser-xml",
    "windowless-xhr-same-origin",
    "windowless-xhr-cors",
    "windowless-xslt",
    "windowless-template",
    "windowless-new-Document",
    "windowless-from-frame",
    "removed-frame",
    "navigated-away",
    "file-url",
    "insecure-http",
    "cross-origin-isolated",
    "extension-content-script",
    "extension-page",
    "privileged-page",
    "pdfjs",
  ];
  const WINDOWLESS_DOCUMENTS = DOCUMENTS.filter(d =>
    d.startsWith("windowless-")
  );

  const PERMISSIONS = [
    "none",
    "allow-top-level",
    "allow-frame-only",
    "deny",
    "granular-override",
    "remote-override",
    "etp-allow-list",
    "exempted-domain",
  ];

  const SUBJECTS = [
    "own-script",
    "same-origin-document",
    "document-domain",
    "extension-content-script",
    "privileged",
  ];

  const CONTENTS = [
    "untouched",
    "solid",
    "known-text",
    "complex",
    "one-row",
    "small",
    "large-key-input",
    "oversized",
    "translucent",
    "opaque",
    "zero-size",
    "write-only",
    "same-origin-media",
  ];

  const TIMINGS = [
    "during-load",
    "after-load",
    "user-gesture",
    "repeated",
    "after-resize",
    "after-context-restore",
    "after-grant",
    "after-revoke",
    "after-reload",
    "after-key-reset",
    "after-clear-site-data",
  ];

  // Representatives used by the collapsed sweep; see README.md for why each
  // collapsed value behaves like its representative.
  const SWEEP = {
    configs: ["efficient", "randomization"],
    holders: [
      "element-attached",
      "element-adopted",
      "element-transferred",
      "offscreen",
      "offscreen-transferred",
      "offscreen-transferred-to-worker",
      "offscreen-posted-to-worker",
    ],
    globals: [
      "window",
      "dedicated-worker",
      "data-worker",
      "shared-worker",
      "service-worker",
    ],
    contexts: ["none", "2d", "webgl2", "webgpu", "bitmaprenderer"],
    options: {
      none: ["default"],
      "2d": ["default", "willReadFrequently", "alpha-false"],
      webgl2: [
        "default",
        "preserveDrawingBuffer",
        "alpha-false",
        "premultipliedAlpha-false",
      ],
      webgpu: ["bgra8unorm-opaque", "bgra8unorm-premultiplied"],
      bitmaprenderer: ["default", "alpha-false"],
    },
    sinks: Object.keys(SINKS).filter(
      k =>
        ![
          "createPattern-getImageData",
          "createImageBitmap-getImageData",
        ].includes(k)
    ),
    limitedContextSinks: [
      "toDataURL",
      "toBlob",
      "convertToBlob",
      "offscreen-toBlob",
      "drawImage-getImageData",
      "createImageBitmap-bitmaprenderer-encode",
    ],
    encodings: ["png", "jpeg"],
  };

  // "yes" or "no".
  function holderValidity(holder, global) {
    if (ELEMENT_HOLDERS.includes(holder)) {
      return global == "window" ? "yes" : "no";
    }
    if (holder == "offscreen") {
      return "yes";
    }
    if (holder == "offscreen-transferred") {
      return global == "window" ? "yes" : "no";
    }
    // An OffscreenCanvas can't be transferred to a service worker.
    if (DEDICATED_WORKERS.includes(global) || global == "shared-worker") {
      return "yes";
    }
    return "no";
  }

  function contextValidity() {
    return "yes";
  }

  function sinkValidity(sink, context, holder, global) {
    const d = SINKS[sink];
    if (d.contexts != "all" && !d.contexts.includes(context)) {
      return "no";
    }
    if (d.holders == "element" && !ELEMENT_HOLDERS.includes(holder)) {
      return "no";
    }
    if (d.holders == "offscreen" && !OFFSCREEN_HOLDERS.includes(holder)) {
      return "no";
    }
    if (d.globals && !d.globals.includes(global)) {
      return "no";
    }
    if (d.family == "capture" && holder == "element-transferred") {
      // captureStream() throws NotSupportedError once control was transferred.
      return "no";
    }
    if (
      sink == "imagebitmap-posted-getImageData" &&
      global == "service-worker"
    ) {
      // A service worker can't start a worker to post the bitmap to.
      return "no";
    }
    if (sink == "transferToImageBitmap-getImageData" && context == "none") {
      return "no";
    }
    return "yes";
  }

  function combine(...values) {
    return values.includes("no") ? "no" : "yes";
  }

  function isEncoded(sink) {
    return SINKS[sink].result == "encoded";
  }

  // ImageCapture.takePhoto() always produces a JPEG; the other encoding sinks
  // take the type from the script.
  function encodingsFor(sink, encodings = SWEEP.encodings) {
    if (sink == "captureStream-ImageCapture") {
      return ["jpeg"];
    }
    return isEncoded(sink) ? encodings : ["none"];
  }

  /**
   * The collapsed sweep: every valid combination of the representatives.
   * Each case is an object with config, holder, global, context, options,
   * sink, encoding and validity.
   */
  function* sweepCases({
    globals = SWEEP.globals,
    contexts = SWEEP.contexts,
  } = {}) {
    for (const config of SWEEP.configs) {
      for (const holder of SWEEP.holders) {
        for (const global of globals) {
          const hv = holderValidity(holder, global);
          if (hv == "no") {
            continue;
          }
          for (const context of contexts) {
            const cv = contextValidity(context, global);
            for (const options of SWEEP.options[context]) {
              for (const sink of SWEEP.sinks) {
                if (
                  (context == "none" || context == "bitmaprenderer") &&
                  !SWEEP.limitedContextSinks.includes(sink)
                ) {
                  continue;
                }
                const validity = combine(
                  hv,
                  cv,
                  sinkValidity(sink, context, holder, global)
                );
                if (validity == "no") {
                  continue;
                }
                const encodings = encodingsFor(sink);
                for (const encoding of encodings) {
                  yield {
                    config,
                    mode: "normal",
                    holder,
                    global,
                    context,
                    options,
                    sink,
                    encoding,
                    content: "complex",
                    document: "top-level",
                    permission: "none",
                    subject: "own-script",
                    timing: "after-load",
                    validity,
                  };
                }
              }
            }
          }
        }
      }
    }
  }

  function caseName(c) {
    return [
      c.config,
      c.mode,
      c.document,
      c.global,
      c.holder,
      c.context,
      c.options,
      c.sink,
      c.encoding,
      c.content,
      c.permission,
      c.subject,
      c.timing,
    ].join(" / ");
  }

  const EXEMPT_SUBJECTS = ["extension-content-script", "privileged"];
  const EXEMPT_DOCUMENTS = ["extension-page", "privileged-page", "pdfjs"];
  const UNIFORM_CONTENTS = ["untouched", "solid", "zero-size"];

  /**
   * What the extraction of a case should return, compared with the same
   * extraction with no protection enabled:
   *   "exact"      - identical,
   *   "noise"      - pixel noise in the two low bits of color channels,
   *   "png-marker" - for a PNG, a randomization chunk added and pixels exact,
   *   "error"      - the extraction throws (write-only canvases).
   * See README.md, "Expected outcomes".
   */
  function expectedOutcome(c) {
    // Exemptions that depend on how a document relates to the exempted site
    // are stated by the case itself.
    if (c.expect) {
      return c.expect;
    }
    if (c.content == "write-only") {
      return "error";
    }
    if (c.content == "zero-size") {
      // Reading a zero-size area throws IndexSizeError, and encoding one gives
      // "data:,".
      return isEncoded(c.sink) ? "exact" : "error";
    }
    if (
      EXEMPT_SUBJECTS.includes(c.subject) ||
      EXEMPT_DOCUMENTS.includes(c.document) ||
      // Randomization doesn't apply to file: documents.
      c.document == "file-url"
    ) {
      return "exact";
    }
    if (SINKS[c.sink].result == "boolean") {
      return "exact";
    }
    if (c.permission == "allow-top-level") {
      return "exact";
    }
    let config = c.config;
    if (
      c.permission == "granular-override" ||
      c.permission == "remote-override"
    ) {
      // The override removes EfficientCanvasRandomization for the site, which
      // leaves CanvasRandomization in effect where it was enabled.
      config =
        config == "both" || config == "randomization"
          ? "randomization"
          : "none";
    }
    if (config == "none") {
      return "exact";
    }
    // Bug 2013976: with both targets enabled, EfficientCanvasRandomization
    // takes precedence, on purpose, to avoid visible noise.
    if (config == "efficient" || config == "both") {
      // A canvas without a context is encoded as an empty image, without a
      // randomization key, unless the sink copies it into another canvas
      // first.
      const encodesItself = c.sink != "createImageBitmap-bitmaprenderer-encode";
      if (
        isEncoded(c.sink) &&
        ["png", "png-explicit", "unsupported"].includes(c.encoding) &&
        !(c.context == "none" && encodesItself)
      ) {
        return "png-marker";
      }
      return "exact";
    }
    // A canvas without a context has nothing drawn.
    if (UNIFORM_CONTENTS.includes(c.content) || c.context == "none") {
      return "exact";
    }
    return "noise";
  }

  return {
    CONFIGS,
    MODES,
    HOLDERS,
    ELEMENT_HOLDERS,
    OFFSCREEN_HOLDERS,
    GLOBALS,
    DEDICATED_WORKERS,
    WORKERS,
    CONTEXTS,
    OPTIONS,
    ENCODINGS,
    SINKS,
    FAMILIES,
    DOCUMENTS,
    WINDOWLESS_DOCUMENTS,
    PERMISSIONS,
    SUBJECTS,
    CONTENTS,
    TIMINGS,
    SWEEP,
    holderValidity,
    contextValidity,
    sinkValidity,
    combine,
    isEncoded,
    encodingsFor,
    sweepCases,
    caseName,
    expectedOutcome,
  };
})();
