/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Content-side additions to canvas_cases.js for the exemption, lifecycle and
 * pinning suites: timings that reuse one canvas, drawing images, reading a
 * canvas from another script, and running cases in a user gesture. Also loaded
 * into an extension content script, where CanvasCaseRunner is absent and only
 * `readById` is used.
 */

/* global CanvasCaseRunner */
/* exported CanvasExtraCases */

// Not in strict mode at the top level, so that a script evaluating this file
// defines CanvasExtraCases globally.
var CanvasExtraCases = (() => {
  "use strict";

  const g = typeof window == "object" ? window : self;
  const MEDIA = "file_canvas_media.svg";
  const CROSS_ORIGIN = ["https://example.com", "https://example.org"];

  const MIME = {
    png: [undefined],
    "png-explicit": ["image/png"],
    jpeg: ["image/jpeg"],
    "jpeg-quality-1": ["image/jpeg", 1.0],
    webp: ["image/webp"],
    bmp: ["image/bmp"],
    ico: ["image/vnd.microsoft.icon"],
    unsupported: ["image/x-canvas-randomization-test"],
    none: [undefined],
  };

  function toBase64(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(s);
  }

  function flipRows(data, w, h) {
    const out = new Uint8Array(data.length);
    const row = w * 4;
    for (let y = 0; y < h; y++) {
      out.set(data.subarray((h - 1 - y) * row, (h - y) * row), y * row);
    }
    return out;
  }

  /**
   * Reads an already drawn canvas through a representative sink, in the
   * format canvas_cases.js returns, without drawing.
   */
  function read(c, canvas) {
    const w = canvas.width;
    const h = canvas.height;
    switch (c.sink) {
      case "getImageData-full": {
        const data = canvas.getContext("2d").getImageData(0, 0, w, h).data;
        return {
          type: "pixels",
          layout: "rgba",
          width: w,
          height: h,
          data: toBase64(new Uint8Array(data)),
        };
      }
      case "toDataURL": {
        const [type, quality] = MIME[c.encoding];
        const data = type
          ? canvas.toDataURL(type, quality)
          : canvas.toDataURL();
        return { type: "encoded", data };
      }
      case "readPixels-full": {
        const gl = canvas.getContext(c.context);
        const out = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
        return {
          type: "pixels",
          layout: "rgba",
          width: w,
          height: h,
          data: toBase64(flipRows(out, w, h)),
        };
      }
      default:
        throw new Error("CanvasExtraCases cannot read with " + c.sink);
    }
  }

  function failure(e) {
    const message = String(e && e.message ? e.message : e);
    return message.startsWith("unsupported:")
      ? { unsupported: message.slice(13) }
      : { error: `${e && e.name}: ${message}` };
  }

  function once(target, type) {
    return new Promise(resolve =>
      target.addEventListener(type, resolve, { once: true })
    );
  }

  async function drawMedia(c, canvas, base) {
    const url =
      c.content == "write-only"
        ? base.replace(...CROSS_ORIGIN) + MEDIA
        : base + MEDIA;
    const img = new g.Image();
    img.src = url;
    await img.decode();
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  }

  async function loseAndRestore(c, canvas) {
    const gl = canvas.getContext(c.context);
    const ext = gl.getExtension("WEBGL_lose_context");
    if (!ext) {
      throw new Error("unsupported: no WEBGL_lose_context");
    }
    canvas.addEventListener("webglcontextlost", e => e.preventDefault());
    const lost = once(canvas, "webglcontextlost");
    ext.loseContext();
    await lost;
    const restored = once(canvas, "webglcontextrestored");
    ext.restoreContext();
    await restored;
  }

  function newCanvas(c, id) {
    const [w, h] = CanvasCaseRunner.sizeOf(c.content);
    const canvas = g.document.createElement("canvas");
    if (id) {
      canvas.id = id;
    }
    canvas.width = w;
    canvas.height = h;
    g.document.body.appendChild(canvas);
    return canvas;
  }

  /**
   * Runs one window case whose timing or content canvas_cases.js does not
   * cover; anything else is run by CanvasCaseRunner on an attached canvas.
   */
  async function runCase(c, base) {
    const env = { base };
    let canvas;
    try {
      canvas = newCanvas(c);
      if (c.content == "same-origin-media" || c.content == "write-only") {
        await drawMedia(c, canvas, base);
        return { results: [read(c, canvas), read(c, canvas)] };
      }
      const first = await CanvasCaseRunner.runCase(c, env, canvas);
      if (!first.results) {
        return first;
      }
      switch (c.timing) {
        case "repeated": {
          const results = [...first.results];
          while (results.length < 5) {
            results.push(read(c, canvas));
          }
          return { results };
        }
        case "after-resize":
        case "after-context-restore": {
          if (c.timing == "after-resize") {
            canvas.width = CanvasCaseRunner.sizeOf(c.content)[0];
          } else {
            await loseAndRestore(c, canvas);
          }
          const second = await CanvasCaseRunner.runCase(c, env, canvas);
          if (!second.results) {
            return second;
          }
          return { results: [first.results[0], second.results[0]] };
        }
        default:
          if (c.content == "translucent") {
            // CanvasCaseRunner draws again before its second extraction, and
            // translucent drawings accumulate, so compare the first
            // extractions of two canvases.
            const other = newCanvas(c);
            const second = await CanvasCaseRunner.runCase(c, env, other);
            other.remove();
            return second.results
              ? { results: [first.results[0], second.results[0]] }
              : second;
          }
          return first;
      }
    } catch (e) {
      return failure(e);
    } finally {
      if (canvas) {
        canvas.remove();
      }
    }
  }

  async function runCases(casesJSON, base) {
    const out = [];
    for (const c of JSON.parse(casesJSON)) {
      out.push(await runCase(c, base));
    }
    return JSON.stringify(out);
  }

  /**
   * Creates and draws the canvas `id` for a case another script will read.
   * Returns a failure, or null.
   */
  async function prepareCanvas(caseJSON, id, base) {
    const c = JSON.parse(caseJSON);
    const canvas = newCanvas(c, id);
    const drawn = await CanvasCaseRunner.runCase(c, { base }, canvas);
    return drawn.results ? null : JSON.stringify(drawn);
  }

  function removeCanvas(id) {
    const canvas = g.document.getElementById(id);
    if (canvas) {
      canvas.remove();
    }
  }

  // Reads canvas `id` of `doc`, which may belong to another global, twice.
  function readById(caseJSON, id, doc) {
    const c = JSON.parse(caseJSON);
    try {
      const canvas = doc.getElementById(id);
      return JSON.stringify({ results: [read(c, canvas), read(c, canvas)] });
    } catch (e) {
      return JSON.stringify(failure(e));
    }
  }

  function readFromParent(caseJSON, id) {
    return readById(caseJSON, id, g.parent.document);
  }

  function dispatch(type, detail) {
    g.dispatchEvent(new g.CustomEvent(type, { detail }));
  }

  let gesture;
  // Runs `cases` in the click handler of a button added at the top of the page.
  function armGesture(casesJSON, base) {
    const button = g.document.createElement("button");
    button.id = "canvas-extra-gesture";
    button.textContent = "Extract";
    g.document.body.prepend(button);
    gesture = new Promise(resolve => {
      button.addEventListener(
        "click",
        () => {
          const active = g.navigator.userActivation.isActive;
          const results = CanvasCaseRunner.runCases(JSON.parse(casesJSON), {
            base,
          });
          resolve(results.then(r => ({ active, results: r })));
        },
        { once: true }
      );
    });
  }

  async function gestureResult() {
    const result = await gesture;
    g.document.getElementById("canvas-extra-gesture").remove();
    return JSON.stringify(result);
  }

  return {
    runCase,
    runCases,
    prepareCanvas,
    removeCanvas,
    readById,
    readFromParent,
    dispatch,
    armGesture,
    gestureResult,
  };
})();
