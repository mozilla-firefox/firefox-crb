/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Runs canvas extraction cases in the global it is loaded in: a page, any
 * kind of worker, or a document the test injected it into. A case says which
 * canvas to create (holder), with which context and options, what to draw
 * (content) and how to read it back (sink and encoding). See README.md.
 *
 * Results are small JSON-friendly objects; pixel data is base64 encoded.
 */

/* exported CanvasCaseRunner */

var CanvasCaseRunner = (() => {
  const g = typeof window == "object" ? window : self;

  const SIZES = {
    "one-row": [32, 1],
    small: [20, 20],
    oversized: [2100, 1100],
    "zero-size": [0, 16],
  };
  function sizeOf(content) {
    return SIZES[content] || [32, 32];
  }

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
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(s);
  }

  function blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  function pixels(data, width, height, layout = "rgba") {
    const bytes =
      data instanceof Uint8Array
        ? data
        : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return { type: "pixels", layout, width, height, data: toBase64(bytes) };
  }

  // Documents without a window, owning the canvas of a case whose document is
  // one of the windowless kinds. Only available where there is a document.
  async function windowlessDocument(kind, base) {
    const d = g.document;
    switch (kind) {
      case "windowless-createHTMLDocument":
        return d.implementation.createHTMLDocument("");
      case "windowless-createDocument":
        return d.implementation.createDocument(
          "http://www.w3.org/1999/xhtml",
          "html",
          null
        );
      case "windowless-DOMParser-html":
        return new DOMParser().parseFromString(
          "<!DOCTYPE html><body></body>",
          "text/html"
        );
      case "windowless-DOMParser-xml":
        return new DOMParser().parseFromString(
          '<html xmlns="http://www.w3.org/1999/xhtml"><body/></html>',
          "application/xhtml+xml"
        );
      case "windowless-xhr-same-origin":
      case "windowless-xhr-cors": {
        const url =
          kind == "windowless-xhr-cors"
            ? base.replace("https://example.com", "https://example.org") +
              "file_canvas_document.xhtml"
            : base + "file_canvas_document.xhtml";
        return new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open("GET", url);
          xhr.responseType = "document";
          xhr.onload = () => resolve(xhr.response);
          xhr.onerror = () => reject(new Error("XHR failed for " + url));
          xhr.send();
        });
      }
      case "windowless-xslt": {
        const parser = new DOMParser();
        const xsl = parser.parseFromString(
          '<xsl:stylesheet version="1.0" ' +
            'xmlns:xsl="http://www.w3.org/1999/XSL/Transform" ' +
            'xmlns="http://www.w3.org/1999/xhtml">' +
            '<xsl:template match="/"><html><body/></html></xsl:template>' +
            "</xsl:stylesheet>",
          "application/xml"
        );
        const processor = new XSLTProcessor();
        processor.importStylesheet(xsl);
        return processor.transformToDocument(
          parser.parseFromString("<root/>", "application/xml")
        );
      }
      case "windowless-template":
      case "windowless-new-Document": {
        // Neither document has a root element to attach the canvas to.
        const doc =
          kind == "windowless-template"
            ? d.createElement("template").content.ownerDocument
            : new Document();
        doc.appendChild(
          doc.createElementNS("http://www.w3.org/1999/xhtml", "html")
        );
        return doc;
      }
      default:
        throw new Error("Unknown windowless document " + kind);
    }
  }

  function createElementIn(doc) {
    if (doc.contentType == "text/html" || doc instanceof HTMLDocument) {
      return doc.createElement("canvas");
    }
    return doc.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
  }

  // Returns { canvas, cleanup } for holders that live in this global.
  async function createHolder(c, width, height, env) {
    const d = g.document;
    const sized = canvas => {
      canvas.width = width;
      canvas.height = height;
      return canvas;
    };
    if (c.holder == "offscreen") {
      return { canvas: new OffscreenCanvas(width, height) };
    }
    if (!d) {
      throw new Error(c.holder + " needs a document");
    }
    let owner = d;
    if (c.document && c.document.startsWith("windowless-")) {
      owner =
        env.windowless ||
        (env.windowless = await windowlessDocument(c.document, env.base));
    }
    switch (c.holder) {
      case "element-attached": {
        const canvas = sized(createElementIn(owner));
        (owner.body || owner.documentElement).appendChild(canvas);
        return { canvas, cleanup: () => canvas.remove() };
      }
      case "element-detached":
        return { canvas: sized(createElementIn(owner)) };
      case "element-removed": {
        const canvas = sized(createElementIn(owner));
        (owner.body || owner.documentElement).appendChild(canvas);
        return { canvas, removeAfterDraw: true };
      }
      case "element-adopted": {
        const other = d.implementation.createHTMLDocument("");
        const canvas = sized(other.createElement("canvas"));
        return { canvas, adoptAfterDraw: owner };
      }
      case "element-shadow-root": {
        const host = owner.createElement("div");
        (owner.body || owner.documentElement).appendChild(host);
        const root = host.attachShadow({ mode: "open" });
        const canvas = sized(owner.createElement("canvas"));
        root.appendChild(canvas);
        return { canvas, cleanup: () => host.remove() };
      }
      case "element-foreign-object": {
        const svg = owner.createElementNS("http://www.w3.org/2000/svg", "svg");
        const fo = owner.createElementNS(
          "http://www.w3.org/2000/svg",
          "foreignObject"
        );
        fo.setAttribute("width", width);
        fo.setAttribute("height", height);
        svg.appendChild(fo);
        const canvas = sized(createElementIn(owner));
        fo.appendChild(canvas);
        (owner.body || owner.documentElement).appendChild(svg);
        return { canvas, cleanup: () => svg.remove() };
      }
      case "element-transferred": {
        const element = sized(createElementIn(owner));
        (owner.body || owner.documentElement).appendChild(element);
        const offscreen = element.transferControlToOffscreen();
        return {
          canvas: element,
          drawOn: offscreen,
          cleanup: () => element.remove(),
        };
      }
      case "offscreen-transferred": {
        const element = sized(createElementIn(owner));
        (owner.body || owner.documentElement).appendChild(element);
        return {
          canvas: element.transferControlToOffscreen(),
          cleanup: () => element.remove(),
        };
      }
      default:
        throw new Error("Holder " + c.holder + " cannot be created here");
    }
  }

  function contextAttributes(c) {
    switch (c.options) {
      case "willReadFrequently":
        return { willReadFrequently: true };
      case "alpha-false":
        return { alpha: false };
      case "display-p3":
        return { colorSpace: "display-p3" };
      case "desynchronized":
        return { desynchronized: true };
      case "preserveDrawingBuffer":
        return { preserveDrawingBuffer: true };
      case "premultipliedAlpha-false":
        return { premultipliedAlpha: false };
      case "antialias-false":
        return { antialias: false };
      default:
        return {};
    }
  }

  async function gpuDevice(env) {
    if (!env.gpuDevice) {
      if (!g.navigator.gpu) {
        throw new Error("unsupported: WebGPU is not exposed");
      }
      const adapter = await g.navigator.gpu.requestAdapter();
      if (!adapter) {
        throw new Error("unsupported: no WebGPU adapter");
      }
      env.gpuDevice = await adapter.requestDevice();
    }
    return env.gpuDevice;
  }

  const WEBGPU_FORMAT = "bgra8unorm";

  function configureWebGPU(ctx, c, device) {
    try {
      ctx.configure({
        device,
        format: WEBGPU_FORMAT,
        alphaMode:
          c.options == "bgra8unorm-premultiplied" ? "premultiplied" : "opaque",
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
    } catch (e) {
      if (String(e.message).includes("not yet supported")) {
        throw new Error("unsupported: " + e.message);
      }
      throw e;
    }
  }

  async function getContext(c, canvas, env) {
    switch (c.context) {
      case "none":
        return null;
      case "2d":
      case "webgl":
      case "webgl2":
      case "bitmaprenderer": {
        const ctx = canvas.getContext(c.context, contextAttributes(c));
        if (!ctx) {
          throw new Error("unsupported: no " + c.context + " context");
        }
        return ctx;
      }
      case "webgpu": {
        const device = await gpuDevice(env);
        const ctx = canvas.getContext("webgpu");
        if (!ctx) {
          throw new Error("unsupported: no webgpu context");
        }
        configureWebGPU(ctx, c, device);
        return ctx;
      }
      default:
        throw new Error("Unknown context " + c.context);
    }
  }

  const KNOWN_TEXT = "<@nv45. F1n63r,Pr1n71n6!";

  function draw2d(ctx, content, w, h) {
    ctx.clearRect(0, 0, w, h);
    if (content == "untouched" || content == "zero-size") {
      return;
    }
    if (content == "solid") {
      ctx.fillStyle = "rgb(40, 120, 200)";
      ctx.fillRect(0, 0, w, h);
      return;
    }
    const alpha = content == "translucent" ? 0.5 : 1;
    if (content == "opaque") {
      ctx.fillStyle = "rgb(250, 250, 250)";
      ctx.fillRect(0, 0, w, h);
    }
    const gradient = ctx.createLinearGradient(0, 0, w, h);
    gradient.addColorStop(0, `rgba(238, 34, 34, ${alpha})`);
    gradient.addColorStop(1, `rgba(34, 34, 238, ${alpha})`);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = `rgba(20, 200, 60, ${alpha})`;
    ctx.fillRect(
      Math.floor(w / 4),
      Math.floor(h / 4),
      Math.ceil(w / 2),
      Math.ceil(h / 2)
    );
    if (w > 1) {
      ctx.fillStyle = `rgba(255, 255, 0, ${alpha})`;
      ctx.fillRect(0, 0, 1, 1);
    }
    if (content == "known-text") {
      ctx.font = "12px sans-serif";
      ctx.fillStyle = "black";
      ctx.fillText(KNOWN_TEXT, 1, Math.min(h, 14));
    }
  }

  function drawGL(gl, content, w, h) {
    if (content == "untouched" || content == "zero-size") {
      return;
    }
    gl.enable(gl.SCISSOR_TEST);
    const clear = (x, y, cw, ch, r, gg, b, a) => {
      gl.scissor(x, y, cw, ch);
      gl.clearColor(r, gg, b, a);
      gl.clear(gl.COLOR_BUFFER_BIT);
    };
    if (content == "solid") {
      clear(0, 0, w, h, 0.16, 0.47, 0.78, 1);
    } else {
      // 4x4 blocks of different colors, so that every region of the canvas
      // has varied pixels.
      const a = content == "translucent" ? 0.5 : 1;
      for (let y = 0; y < h; y += 4) {
        for (let x = 0; x < w; x += 4) {
          clear(
            x,
            y,
            4,
            4,
            ((x * 7) % 32) / 32,
            ((y * 5) % 32) / 32,
            ((x + y) % 16) / 16,
            a
          );
        }
      }
    }
    gl.disable(gl.SCISSOR_TEST);
  }

  const GRADIENT_WGSL = `
    @vertex fn vs(@builtin(vertex_index) i : u32) -> @builtin(position) vec4f {
      var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
      return vec4f(p[i], 0.0, 1.0);
    }
    @fragment fn fs(@builtin(position) pos : vec4f) -> @location(0) vec4f {
      return vec4f(fract(pos.x / 13.0), fract(pos.y / 7.0), 0.5, 1.0);
    }`;

  async function drawWebGPU(ctx, c, env) {
    const device = await gpuDevice(env);
    const format = WEBGPU_FORMAT;
    // transferToImageBitmap() unconfigures the context.
    configureWebGPU(ctx, c, device);
    const texture = ctx.getCurrentTexture();
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: texture.createView(),
          clearValue: { r: 0.16, g: 0.47, b: 0.78, a: 1 },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });
    if (c.content != "solid" && c.content != "untouched") {
      const key = "pipeline-" + format;
      if (!env[key]) {
        const module = device.createShaderModule({ code: GRADIENT_WGSL });
        env[key] = device.createRenderPipeline({
          layout: "auto",
          vertex: { module, entryPoint: "vs" },
          fragment: { module, entryPoint: "fs", targets: [{ format }] },
        });
      }
      pass.setPipeline(env[key]);
      pass.draw(3);
    }
    pass.end();
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
    // Readbacks of a WebGPU canvas see the last presented frame.
    await nextFrame();
  }

  async function draw(c, canvas, ctx, w, h, env) {
    switch (c.context) {
      case "none":
        return;
      case "2d":
        draw2d(ctx, c.content, w, h);
        return;
      case "webgl":
      case "webgl2":
        drawGL(ctx, c.content, w, h);
        return;
      case "webgpu":
        await drawWebGPU(ctx, c, env);
        return;
      case "bitmaprenderer": {
        const source = new OffscreenCanvas(Math.max(w, 1), Math.max(h, 1));
        draw2d(source.getContext("2d"), c.content, w, h);
        ctx.transferFromImageBitmap(source.transferToImageBitmap());
      }
    }
  }

  // Lets a transferred canvas show its last frame on the element side.
  function nextFrame() {
    if (typeof g.requestAnimationFrame == "function") {
      return new Promise(resolve =>
        g.requestAnimationFrame(() => g.requestAnimationFrame(resolve))
      );
    }
    // Shared and service workers have no animation frames; give the canvas
    // time to present.
    return new Promise(resolve => setTimeout(resolve, 100));
  }

  // The element side of a transferred canvas shows the OffscreenCanvas's
  // frames asynchronously; wait until two consecutive frames look the same,
  // and aren't blank while the frame may still be on its way.
  async function waitForPresentedFrame(element, w, h) {
    let previous;
    for (let i = 0; i < 30; i++) {
      await nextFrame();
      const scratch = newScratch2d(w, h);
      scratch.drawImage(element, 0, 0);
      const data = scratch.getImageData(
        0,
        0,
        Math.max(w, 1),
        Math.max(h, 1)
      ).data;
      const snapshot = data.join(",");
      if (snapshot == previous && (data.some(v => v) || i >= 10)) {
        return;
      }
      previous = snapshot;
    }
  }

  function newScratch2d(w, h) {
    const scratch = new OffscreenCanvas(Math.max(w, 1), Math.max(h, 1));
    return scratch.getContext("2d");
  }

  async function encodedFromElement(canvas, encoding, method) {
    const [type, quality] = MIME[encoding];
    if (method == "toDataURL") {
      const data = type ? canvas.toDataURL(type, quality) : canvas.toDataURL();
      return { type: "encoded", data };
    }
    const blob = await new Promise(resolve =>
      type ? canvas.toBlob(resolve, type, quality) : canvas.toBlob(resolve)
    );
    return { type: "encoded", data: await blobToDataURL(blob) };
  }

  async function encodedFromOffscreen(canvas, encoding, method) {
    const [type, quality] = MIME[encoding];
    let blob;
    if (method == "convertToBlob") {
      const options = {};
      if (type) {
        options.type = type;
      }
      if (quality !== undefined) {
        options.quality = quality;
      }
      blob = await canvas.convertToBlob(options);
    } else {
      blob = await canvas.toBlob(type, quality);
    }
    return { type: "encoded", data: await blobToDataURL(blob) };
  }

  function readGL(gl, x, y, w, h) {
    const out = new Uint8Array(w * h * 4);
    gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out;
  }

  // WebGL rows are bottom-up; flip so every pixel result is top-down.
  function flipRows(data, w, h) {
    const out = new Uint8Array(data.length);
    const row = w * 4;
    for (let y = 0; y < h; y++) {
      out.set(data.subarray((h - 1 - y) * row, (h - y) * row), y * row);
    }
    return out;
  }

  async function mapTextureToBytes(device, texture, w, h, bytesPerPixel) {
    const bytesPerRow = Math.ceil((w * bytesPerPixel) / 256) * 256;
    const buffer = device.createBuffer({
      size: bytesPerRow * h,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [w, h]);
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const mapped = new Uint8Array(buffer.getMappedRange());
    const out = new Uint8Array(w * h * bytesPerPixel);
    for (let y = 0; y < h; y++) {
      out.set(
        mapped.subarray(y * bytesPerRow, y * bytesPerRow + w * bytesPerPixel),
        y * w * bytesPerPixel
      );
    }
    buffer.unmap();
    buffer.destroy();
    return out;
  }

  function readBitmapElsewhere(bitmap, w, h, env) {
    // Reads an ImageBitmap in a different global: a dedicated worker made for
    // it here, from a blob: URL so that opaque-origin globals can start it.
    const url = URL.createObjectURL(
      new Blob([WORKER_BODY(env.base)], { type: "text/javascript" })
    );
    return new Promise((resolve, reject) => {
      const worker = new Worker(url);
      worker.onmessage = e => {
        worker.terminate();
        URL.revokeObjectURL(url);
        e.data.error ? reject(new Error(e.data.error)) : resolve(e.data.result);
      };
      worker.onerror = e => {
        e.preventDefault();
        worker.terminate();
        URL.revokeObjectURL(url);
        reject(
          new Error("bitmap reader failed: " + (e.message || "worker error"))
        );
      };
      worker.postMessage(
        { readBitmap: bitmap, width: w, height: h, base: env.base },
        [bitmap]
      );
    });
  }

  function pointGrid(ctx, w, h, usePath2D) {
    let path;
    if (usePath2D) {
      path = new Path2D();
      path.arc(w / 2, h / 2, w / 3, 0, Math.PI * 2);
    } else {
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, w / 3, 0, Math.PI * 2);
    }
    const answers = [];
    for (let y = 0; y < h; y += 4) {
      for (let x = 0; x < w; x += 4) {
        answers.push(
          (usePath2D ? ctx.isPointInPath(path, x, y) : ctx.isPointInPath(x, y))
            ? 1
            : 0,
          (
            usePath2D
              ? ctx.isPointInStroke(path, x, y)
              : ctx.isPointInStroke(x, y)
          )
            ? 1
            : 0
        );
      }
    }
    return { type: "boolean", data: answers.join("") };
  }

  async function videoTrackOf(stream) {
    const [track] = stream.getVideoTracks();
    if (track) {
      return track;
    }
    return new Promise(resolve => {
      stream.onaddtrack = e => resolve(e.track);
    });
  }

  /**
   * Runs one extraction of an already drawn canvas. `h` is the holder object
   * from createHolder, `ctx` its context.
   */
  // One case per sink, kept together so the sinks can be compared.
  // eslint-disable-next-line complexity
  async function extract(c, h, ctx, w, hgt, env) {
    const canvas = h.canvas;
    switch (c.sink) {
      case "toDataURL":
      case "toBlob":
        if (h.drawOn) {
          await waitForPresentedFrame(canvas, w, hgt);
        }
        return encodedFromElement(canvas, c.encoding, c.sink);
      case "convertToBlob":
      case "offscreen-toBlob":
        return encodedFromOffscreen(canvas, c.encoding, c.sink);
      case "getImageData-full":
        return pixels(ctx.getImageData(0, 0, w, hgt).data, w, hgt);
      case "getImageData-subrect": {
        const x = Math.floor(w / 4);
        const y = Math.floor(hgt / 4);
        const sw = Math.max(1, Math.floor(w / 2));
        const sh = Math.max(1, Math.floor(hgt / 2));
        const result = pixels(ctx.getImageData(x, y, sw, sh).data, sw, sh);
        result.region = { x, y, width: sw, height: sh };
        result.full = pixels(ctx.getImageData(0, 0, w, hgt).data, w, hgt).data;
        return result;
      }
      case "getImageData-out-of-bounds": {
        const data = ctx.getImageData(-2, -2, w + 4, hgt + 4).data;
        const out = new Uint8Array(w * hgt * 4);
        for (let y = 0; y < hgt; y++) {
          out.set(
            data.subarray(
              ((y + 2) * (w + 4) + 2) * 4,
              ((y + 2) * (w + 4) + 2 + w) * 4
            ),
            y * w * 4
          );
        }
        return pixels(out, w, hgt);
      }
      case "getImageData-display-p3":
        return pixels(
          ctx.getImageData(0, 0, w, hgt, { colorSpace: "display-p3" }).data,
          w,
          hgt
        );
      case "putImageData-roundtrip": {
        const first = ctx.getImageData(0, 0, w, hgt);
        ctx.putImageData(first, 0, 0);
        return pixels(ctx.getImageData(0, 0, w, hgt).data, w, hgt);
      }
      case "readPixels-full":
        return pixels(flipRows(readGL(ctx, 0, 0, w, hgt), w, hgt), w, hgt);
      case "readPixels-subrect": {
        const x = Math.floor(w / 4);
        const y = Math.floor(hgt / 4);
        const sw = Math.max(1, Math.floor(w / 2));
        const sh = Math.max(1, Math.floor(hgt / 2));
        const sub = flipRows(readGL(ctx, x, hgt - y - sh, sw, sh), sw, sh);
        return pixels(sub, sw, sh);
      }
      case "readPixels-out-of-bounds": {
        // Reads past every edge of the drawing buffer; the part inside it is
        // compared with the original.
        const data = readGL(ctx, -2, -2, w + 4, hgt + 4);
        const out = new Uint8Array(w * hgt * 4);
        for (let y = 0; y < hgt; y++) {
          out.set(
            data.subarray(
              ((y + 2) * (w + 4) + 2) * 4,
              ((y + 2) * (w + 4) + 2 + w) * 4
            ),
            y * w * 4
          );
        }
        return pixels(flipRows(out, w, hgt), w, hgt);
      }
      case "readPixels-other-format": {
        const gl = ctx;
        const format = gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_FORMAT);
        const type = gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE);
        const ArrayType =
          { [gl.FLOAT]: Float32Array, [gl.UNSIGNED_BYTE]: Uint8Array }[type] ||
          Uint16Array;
        const channels = { [gl.RGB]: 3, [gl.ALPHA]: 1 }[format] || 4;
        const out = new ArrayType(w * hgt * channels);
        gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
        gl.readPixels(0, 0, w, hgt, format, type, out);
        gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
        const result = pixels(new Uint8Array(out.buffer), w, hgt, "bytes");
        result.format = `${format}/${type}`;
        return result;
      }
      case "readPixels-pack-buffer": {
        const gl = ctx;
        const size = w * hgt * 4;
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
        gl.bufferData(gl.PIXEL_PACK_BUFFER, size, gl.STREAM_READ);
        gl.readPixels(0, 0, w, hgt, gl.RGBA, gl.UNSIGNED_BYTE, 0);
        const out = new Uint8Array(size);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, out);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        gl.deleteBuffer(buffer);
        return pixels(flipRows(out, w, hgt), w, hgt, "bytes");
      }
      case "getBufferSubData-vertices": {
        const gl = ctx;
        const values = new Uint8Array(4096);
        for (let i = 0; i < values.length; i++) {
          values[i] = (i * 37 + 11) & 0xff;
        }
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, values, gl.STATIC_DRAW);
        const out = new Uint8Array(values.length);
        gl.getBufferSubData(gl.ARRAY_BUFFER, 0, out);
        gl.deleteBuffer(buffer);
        return pixels(out, values.length / 4, 1, "bytes");
      }
      case "copyTexImage2D-readPixels": {
        const gl = ctx;
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        // An opaque framebuffer can only be copied without alpha.
        const format = gl.getContextAttributes().alpha ? gl.RGBA : gl.RGB;
        gl.copyTexImage2D(gl.TEXTURE_2D, 0, format, 0, 0, w, hgt, 0);
        const fb = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(
          gl.FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0,
          gl.TEXTURE_2D,
          texture,
          0
        );
        const out = flipRows(readGL(gl, 0, 0, w, hgt), w, hgt);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.deleteFramebuffer(fb);
        gl.deleteTexture(texture);
        return pixels(out, w, hgt);
      }
      case "drawImage-getImageData":
      case "createPattern-getImageData": {
        if (h.drawOn) {
          await waitForPresentedFrame(canvas, w, hgt);
        }
        const scratch = newScratch2d(w, hgt);
        if (c.sink == "drawImage-getImageData") {
          scratch.drawImage(canvas, 0, 0);
        } else {
          scratch.fillStyle = scratch.createPattern(canvas, "no-repeat");
          scratch.fillRect(0, 0, w, hgt);
        }
        return pixels(scratch.getImageData(0, 0, w, hgt).data, w, hgt);
      }
      case "createImageBitmap-getImageData": {
        if (h.drawOn) {
          await waitForPresentedFrame(canvas, w, hgt);
        }
        const bitmap = await g.createImageBitmap(canvas);
        const scratch = newScratch2d(w, hgt);
        scratch.drawImage(bitmap, 0, 0);
        return pixels(scratch.getImageData(0, 0, w, hgt).data, w, hgt);
      }
      case "createImageBitmap-bitmaprenderer-encode": {
        if (h.drawOn) {
          await waitForPresentedFrame(canvas, w, hgt);
        }
        const bitmap = await g.createImageBitmap(canvas);
        const target = new OffscreenCanvas(w, hgt);
        target.getContext("bitmaprenderer").transferFromImageBitmap(bitmap);
        return encodedFromOffscreen(target, c.encoding, "convertToBlob");
      }
      case "transferToImageBitmap-getImageData": {
        const bitmap = canvas.transferToImageBitmap();
        const scratch = newScratch2d(w, hgt);
        scratch.drawImage(bitmap, 0, 0);
        return pixels(scratch.getImageData(0, 0, w, hgt).data, w, hgt);
      }
      case "imagebitmap-posted-getImageData": {
        if (h.drawOn) {
          await waitForPresentedFrame(canvas, w, hgt);
        }
        const bitmap = await g.createImageBitmap(canvas);
        return readBitmapElsewhere(bitmap, w, hgt, env);
      }
      case "texImage2D-readPixels": {
        if (h.drawOn) {
          await waitForPresentedFrame(canvas, w, hgt);
        }
        const gl = new OffscreenCanvas(w, hgt).getContext("webgl2");
        if (!gl) {
          throw new Error("unsupported: no webgl2 context for texImage2D");
        }
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          canvas
        );
        const fb = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(
          gl.FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0,
          gl.TEXTURE_2D,
          texture,
          0
        );
        // Texture row 0 is the top of the source image, so no flip.
        return pixels(readGL(gl, 0, 0, w, hgt), w, hgt);
      }
      case "webgpu-copyExternalImageToTexture": {
        if (h.drawOn) {
          await waitForPresentedFrame(canvas, w, hgt);
        }
        const device = await gpuDevice(env);
        const texture = device.createTexture({
          size: [w, hgt],
          format: "rgba8unorm",
          usage:
            GPUTextureUsage.COPY_DST |
            GPUTextureUsage.COPY_SRC |
            GPUTextureUsage.RENDER_ATTACHMENT,
        });
        device.queue.copyExternalImageToTexture(
          { source: canvas },
          { texture },
          [w, hgt]
        );
        const out = await mapTextureToBytes(device, texture, w, hgt, 4);
        texture.destroy();
        return pixels(out, w, hgt);
      }
      case "videoframe-copyTo": {
        if (h.drawOn) {
          await waitForPresentedFrame(canvas, w, hgt);
        }
        const frame = new VideoFrame(canvas, { timestamp: 0 });
        const out = new Uint8Array(frame.allocationSize());
        const layout = await frame.copyTo(out);
        const format = frame.format;
        frame.close();
        const stride = layout[0].stride;
        const packed = new Uint8Array(w * hgt * 4);
        for (let y = 0; y < hgt; y++) {
          packed.set(out.subarray(y * stride, y * stride + w * 4), y * w * 4);
        }
        const kind =
          { RGBA: "rgba", BGRA: "bgra", RGBX: "rgbx", BGRX: "bgrx" }[format] ||
          "bytes";
        return pixels(packed, w, hgt, kind);
      }
      case "videoframe-drawImage": {
        if (h.drawOn) {
          await waitForPresentedFrame(canvas, w, hgt);
        }
        const frame = new VideoFrame(canvas, { timestamp: 0 });
        const scratch = newScratch2d(w, hgt);
        scratch.drawImage(frame, 0, 0);
        frame.close();
        return pixels(scratch.getImageData(0, 0, w, hgt).data, w, hgt);
      }
      case "captureStream-ImageCapture": {
        if (typeof g.ImageCapture != "function") {
          throw new Error("unsupported: ImageCapture is not exposed");
        }
        const stream = canvas.captureStream(10);
        const track = await videoTrackOf(stream);
        const capture = new g.ImageCapture(track);
        // Gecko implements the event-based version of takePhoto().
        const blob = await new Promise((resolve, reject) => {
          capture.onphoto = e => resolve(e.data);
          capture.onerror = e =>
            reject(
              new Error(
                "ImageCapture error " +
                  (e.imageCaptureError && e.imageCaptureError.code)
              )
            );
          capture.takePhoto();
        });
        stream.getTracks().forEach(t => t.stop());
        return { type: "encoded", data: await blobToDataURL(blob) };
      }
      case "isPointInPath-current-path":
        return pointGrid(ctx, w, hgt, false);
      case "isPointInPath-Path2D":
        return pointGrid(ctx, w, hgt, true);
      default:
        throw new Error("Unknown sink " + c.sink);
    }
  }

  const SINKS_NEEDING_GPU = ["webgpu-copyExternalImageToTexture"];

  const EXTRACTION_TIMEOUT_MS = 10000;
  function withTimeout(promise, what, ms = EXTRACTION_TIMEOUT_MS) {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${what} did not finish in ${ms}ms`)),
          ms
        );
      }),
    ]).finally(() => clearTimeout(timer));
  }

  /**
   * Runs a case twice (the canvas is redrawn before each extraction, so
   * extractions that clear or consume the drawing buffer behave the same for
   * every context). `provided` is an OffscreenCanvas transferred from the page
   * for the worker holders.
   */
  async function runCase(c, env, provided) {
    const [w, hgt] = sizeOf(c.content);
    let holder;
    try {
      holder = provided
        ? { canvas: provided }
        : await createHolder(c, w, hgt, env);
      const drawTarget = holder.drawOn || holder.canvas;
      // Getting the device the first time is asynchronous, and must not happen
      // between drawing and reading, when a WebGL canvas may be presented and
      // cleared.
      if (c.context == "webgpu" || SINKS_NEEDING_GPU.includes(c.sink)) {
        await gpuDevice(env);
      }
      const ctx = await getContext(c, drawTarget, env);
      const results = [];
      for (let i = 0; i < 2; i++) {
        await draw(c, drawTarget, ctx, w, hgt, env);
        if (holder.removeAfterDraw) {
          holder.canvas.remove();
        }
        if (holder.adoptAfterDraw) {
          holder.adoptAfterDraw.adoptNode(holder.canvas);
        }
        results.push(
          await withTimeout(extract(c, holder, ctx, w, hgt, env), c.sink)
        );
      }
      return { results };
    } catch (e) {
      const message = String(e && e.message ? e.message : e);
      return message.startsWith("unsupported:")
        ? { unsupported: message.slice(13) }
        : { error: `${e && e.name}: ${message}` };
    } finally {
      if (holder && holder.cleanup) {
        holder.cleanup();
      }
    }
  }

  async function runCases(cases, env) {
    const out = [];
    for (const c of cases) {
      out.push(await runCase(c, env));
    }
    return out;
  }

  // Message protocol shared by every worker kind:
  //   { cases, base, canvas? } -> { results }
  //   { readBitmap, width, height } -> { result }
  //   { forward: true, cases, base } (nested worker) -> forwarded results
  function installWorkerHandler(port) {
    const target = port || self;
    const env = {};
    target.onmessage = e => {
      // A service worker may be stopped once its event handlers return, so
      // keep the message event alive until the reply is sent.
      const done = handle(e);
      if (e.waitUntil) {
        e.waitUntil(done);
      }
    };
    const handle = async e => {
      const msg = e.data;
      const reply = e.ports && e.ports[0] ? e.ports[0] : port || self;
      try {
        if (msg.readBitmap) {
          const scratch = newScratch2d(msg.width, msg.height);
          scratch.drawImage(msg.readBitmap, 0, 0);
          reply.postMessage({
            result: pixels(
              scratch.getImageData(0, 0, msg.width, msg.height).data,
              msg.width,
              msg.height
            ),
          });
          return;
        }
        env.base = msg.base;
        if (msg.nested) {
          const child = new Worker(msg.base + "file_canvas_host_worker.js");
          child.onmessage = ce => {
            child.terminate();
            reply.postMessage(ce.data);
          };
          child.postMessage(
            { ...msg, nested: false },
            msg.canvas ? [msg.canvas] : []
          );
          return;
        }
        const results = msg.canvas
          ? [await runCase(msg.cases[0], env, msg.canvas)]
          : await runCases(msg.cases, env);
        reply.postMessage({ results });
      } catch (err) {
        reply.postMessage({ error: String(err) });
      }
    };
  }

  const WORKER_BODY = base =>
    `importScripts(${JSON.stringify(base + "canvas_cases.js")});` +
    "CanvasCaseRunner.installWorkerHandler();";

  async function startWorker(kind, base) {
    switch (kind) {
      case "dedicated-worker":
      case "nested-worker":
        return { worker: new Worker(base + "file_canvas_host_worker.js") };
      case "blob-worker": {
        const url = URL.createObjectURL(
          new Blob([WORKER_BODY(base)], { type: "text/javascript" })
        );
        return {
          worker: new Worker(url),
          cleanup: () => URL.revokeObjectURL(url),
        };
      }
      case "data-worker":
        return {
          worker: new Worker(
            "data:text/javascript," + encodeURIComponent(WORKER_BODY(base))
          ),
        };
      case "shared-worker": {
        const shared = new SharedWorker(
          base + "file_canvas_host_shared_worker.js",
          "canvas-" + Math.random()
        );
        shared.port.start();
        return { worker: shared.port };
      }
      case "service-worker": {
        const reg = await g.navigator.serviceWorker.register(
          base + "file_canvas_host_service_worker.js",
          { scope: base }
        );
        const sw = reg.installing || reg.waiting || reg.active;
        if (sw.state != "activated") {
          await new Promise(resolve =>
            sw.addEventListener(
              "statechange",
              () => sw.state == "activated" && resolve()
            )
          );
        }
        return { worker: sw, cleanup: () => reg.unregister() };
      }
      default:
        throw new Error("Unknown worker kind " + kind);
    }
  }

  // Every case of the message gets EXTRACTION_TIMEOUT_MS twice in the worker,
  // so this only fires if the worker never answers (e.g. a transfer it can't
  // receive).
  function ask(worker, message, transfer = []) {
    const channel = new MessageChannel();
    const limit = EXTRACTION_TIMEOUT_MS * (2 * message.cases.length + 1);
    return withTimeout(
      new Promise((resolve, reject) => {
        channel.port1.onmessage = e => {
          channel.port1.close();
          e.data.error
            ? reject(new Error(e.data.error))
            : resolve(e.data.results);
        };
        worker.postMessage(message, [channel.port2, ...transfer]);
      }),
      "the worker's reply",
      limit
    );
  }

  // The canvas a worker holder gets from the page, transferred with the case.
  function canvasForWorker(c) {
    const [w, hgt] = sizeOf(c.content);
    if (c.holder == "offscreen-posted-to-worker") {
      return { canvas: new OffscreenCanvas(w, hgt) };
    }
    const element = g.document.createElement("canvas");
    element.width = w;
    element.height = hgt;
    g.document.body.appendChild(element);
    return {
      canvas: element.transferControlToOffscreen(),
      cleanup: () => element.remove(),
    };
  }

  /**
   * Runs cases that all share one global kind, from a window. Returns the
   * results as a JSON string, so they cross into the test unchanged.
   */
  // A worker kind that never received a transferred canvas won't receive the
  // next one either; remember it for the life of this document instead of
  // waiting for each.
  const unanswered = new Map();

  async function runInGlobal(cases, base) {
    const kind = cases[0].global;
    if (kind == "window") {
      return JSON.stringify(await runCases(cases, { base }));
    }
    const { worker, cleanup } = await startWorker(kind, base);
    const nested = kind == "nested-worker";
    try {
      const results = [];
      const batch = [];
      const flush = async () => {
        if (batch.length) {
          results.push(
            ...(await ask(worker, { cases: batch.splice(0), base, nested }))
          );
        }
      };
      for (const c of cases) {
        if (
          c.holder == "offscreen-transferred-to-worker" ||
          c.holder == "offscreen-posted-to-worker"
        ) {
          await flush();
          const key = kind + "|" + c.holder;
          if (unanswered.has(key)) {
            results.push({ error: unanswered.get(key) });
            continue;
          }
          const { canvas, cleanup: done } = canvasForWorker(c);
          try {
            results.push(
              ...(await ask(worker, { cases: [c], base, nested, canvas }, [
                canvas,
              ]))
            );
          } catch (e) {
            const message = String(e);
            if (message.includes("the worker's reply did not finish")) {
              unanswered.set(key, message);
            }
            results.push({ error: message });
          } finally {
            done && done();
          }
        } else {
          batch.push(c);
        }
      }
      await flush();
      return JSON.stringify(results);
    } finally {
      if (worker.terminate) {
        worker.terminate();
      }
      cleanup && (await cleanup());
    }
  }

  return {
    runCase,
    runCases,
    runInGlobal,
    installWorkerHandler,
    sizeOf,
    windowlessDocument,
  };
})();
