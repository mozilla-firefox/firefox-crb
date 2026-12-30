# Canvas randomization tests

These tests check that canvas fingerprinting protection applies to every way a
page can read pixels back from a canvas, in every kind of document and
global, and that it leaves alone what it should. This file explains, from the
beginning, how the set of tested cases is built and why each part of it
exists. `canvas_dimensions.js` is the same description in code.

## What is being protected

A canvas fingerprint is the pixels a script draws and reads back. They depend
on the GPU, the drivers, the fonts and the anti-aliasing of the machine, and
are stable, so they identify it. Two fingerprinting protection targets
(`RFPTargets.inc`) make them unstable between sites and sessions:

- **CanvasRandomization** adds noise to the pixels returned by a readback: a
  few bytes, chosen from the pixels themselves and a per-session key, have
  one of their two lowest bits flipped. Alpha is never changed.
- **EfficientCanvasRandomization** leaves the pixels alone and adds a chunk
  derived from the key to PNG encodings, which changes their bytes and so any
  hash taken of them.

When both are enabled, EfficientCanvasRandomization takes precedence: pixel
noise produces visible artifacts on some sites, and the chunk is enough
against fingerprinters that hash encoded images (bug 2013976).

The key is a per-session secret held in the cookie jar settings of the
document or worker that reads the canvas. It differs between first parties,
between normal and private browsing, between containers, and after the keys
are reset. A canvas permission for the site, or an exempt caller (the system
principal, chrome: and resource: documents such as PDF.js, extensions)
returns the pixels unchanged.

## What can change the outcome

Whether a readback comes back unchanged, with noise, or with a PNG chunk is
decided by these inputs. Each is a dimension of the matrix, because some code
path depends on it.

**Configuration.** Which of the two targets is enabled: neither, Efficient
only, CanvasRandomization only, or both. Firefox ships Efficient only in
normal windows (baseline protection) and both in private windows and under
ETP Strict.

**Browsing mode.** Normal window, private window, container tab. Each has its
own key, so the same canvas gets different noise in each.

**Canvas holder.** What object holds the pixels decides which code reads them
and which document's key and permission apply:
an `HTMLCanvasElement` attached to its document, never attached, removed after
drawing, adopted from another document, inside a shadow root or an SVG
`foreignObject`, or whose control was transferred to an OffscreenCanvas (read
from the element side); an `OffscreenCanvas` constructed by script, obtained
from `transferControlToOffscreen()` and kept on the main thread, transferred
to a worker, or constructed on the main thread and posted to a worker.

**Global.** Where the reading script runs: a window, a dedicated worker, a
dedicated worker started by another worker, one started from a `blob:` URL,
one started from a `data:` URL (which has an opaque origin), a shared worker,
a service worker. Windows take the key from their document, dedicated workers
from their parent, shared workers from the client that created them, and
service workers derive their own.

**Context type and options.** No context, `2d`, `webgl`, `webgl2`, `webgpu`,
`bitmaprenderer`. Each keeps its pixels in a different place and implements
its own readbacks. Context options change the backing store
(`willReadFrequently` selects a software 2d canvas, `alpha: false` an opaque
one, `preserveDrawingBuffer` keeps the WebGL buffer after compositing, WebGPU
formats and alpha modes change the texture layout).

**Sink.** The API through which pixels, or information derived from them,
reach script:
- encodings: `toDataURL`, `toBlob`, `OffscreenCanvas.convertToBlob` and its
  deprecated `toBlob`, a bitmaprenderer canvas re-encoding an ImageBitmap of
  the canvas, `ImageCapture.takePhoto()` on a captured stream;
- 2d readbacks: `getImageData` of the whole canvas, of a sub-rectangle, of a
  rectangle reaching outside the canvas, in display-p3, and after a
  `putImageData` round trip;
- WebGL readbacks: `readPixels` of the whole canvas, of a sub-rectangle, in
  the implementation's other read format, into a
  pixel-pack buffer read with `getBufferSubData`, `getBufferSubData` of a
  vertex buffer, and `readPixels` after `copyTexImage2D`;
- reading through another canvas or API: drawing the canvas into a 2d canvas
  (`drawImage`, `createPattern`, `createImageBitmap`), `transferToImageBitmap`,
  posting an ImageBitmap of the canvas to another global, uploading it to
  WebGL with `texImage2D`, copying it into a WebGPU texture with
  `copyExternalImageToTexture`;
- video: a `VideoFrame` of the canvas read with `copyTo` or drawn into a 2d
  canvas, and a photo taken from `captureStream()` with `ImageCapture`;
- hit tests: `isPointInPath` and `isPointInStroke`, on the current path and
  with a `Path2D`.

**Encoding.** For encoding sinks: PNG by default and when asked for, JPEG,
JPEG at quality 1, WebP, BMP, ICO, and a type no encoder supports (which falls
back to PNG). Only the PNG encoder adds the EfficientCanvasRandomization
chunk; every encoder encodes the pixels it is given.

**Document.** Which document owns the canvas and runs the script decides
whose key and permission apply. Documents loaded from the network get their
cookie jar settings from the load; documents created without a load (initial
`about:blank`, `javascript:` URL documents, `about:blank` popups, documents
without a window) create them on demand and inherit the key from their
parent, opener or creator:
top level; same-origin, same-site and cross-site frames; a frame inside a
cross-site frame; sandboxed frames with and without `allow-same-origin`; a top
level document sandboxed by CSP; `srcdoc`; the initial `about:blank` of a frame
and an explicit `about:blank`; `data:`, `blob:` and `javascript:` documents;
a document replaced with `document.open()`; same-origin, `about:blank` and
cross-site popups, a popup opened by a cross-site frame, a `blob:` popup;
documents without a window created by `createHTMLDocument`, `createDocument`,
`DOMParser` (HTML and XML), `XMLHttpRequest` (same-origin and CORS), XSLT,
`<template>`, `new Document()`, and by a frame for its parent; the document of
a removed frame and one kept after its frame navigated away; `file:`,
insecure `http:` and cross-origin isolated documents; extension content
scripts and pages; privileged pages and PDF.js. A `noopener` popup and a
`data:` popup are not reachable by a page and are not tested.

**Permission.** No canvas permission, allowed for the top-level site, allowed
only for a frame's own origin, denied, a per-site override that removes
EfficientCanvasRandomization (granular override pref or Remote Settings).
Only the top-level site's permission counts. Two kinds of site exemption also
turn randomization off: the ETP allow list ("turn off protections for this
site"), which applies to the site's frames and workers too but not to full
RFP, and `privacy.resistFingerprinting.exemptedDomains`, which applies to
each listed site's own documents and workers, not to other sites it frames.

**Script origin.** The canvas's own document, another same-origin document, a
same-site document after `document.domain`, an extension content script, a
privileged caller. The calling script's principal decides exemption.

**Content.** What is drawn changes which branch of the randomization runs:
an untouched canvas or a single solid color is never randomized (all pixels
equal); a single row of different pixels is; drawn data under 2500 bytes
uses a SipHash key derivation and larger data HMAC-SHA256; very large
canvases, translucent and opaque content, a zero-size canvas, known
fingerprinting text, a same-origin image, and a cross-origin image without
CORS (the canvas becomes write-only and extraction throws).

**Timing.** During page load, after load, in a user gesture, the same
extraction repeated, after a resize, after a WebGL context loss and restore,
after a permission is granted or revoked during the session, after a reload,
after the keys are reset, after clearing site data.

## Which combinations exist

Not every combination is possible:
- elements exist only in windows; a transferred OffscreenCanvas can be sent
  to dedicated and shared workers, but not to service workers;
- `toDataURL`, `toBlob` and `captureStream` need an element, and
  `captureStream` throws once control was transferred; `convertToBlob` and
  `transferToImageBitmap` need an OffscreenCanvas;
- each 2d and WebGL readback needs its context;
- `VideoFrame` exists in windows and dedicated workers,
  WebGPU behind its prefs in windows and workers;
- `ImageCapture.takePhoto()` always returns a JPEG;
- a document without a window only matters for an element it owns; any other
  canvas it touches belongs to the window that created it.

## Expected outcomes

Compared with the same extraction with no target enabled, a case should be:
- **exact** with no target, for an exempt caller or document, with a
  top-level canvas permission, for hit tests, for a canvas without a context
  or with uniform content, for `file:` documents, and for raw readbacks and
  non-PNG encodings when EfficientCanvasRandomization applies;
- **with a PNG chunk** for PNG encodings when EfficientCanvasRandomization
  applies (both targets or Efficient alone): bytes changed by the chunk,
  decoded pixels unchanged;
- **with noise** for everything else when only CanvasRandomization applies;
- **an error** for a write-only canvas.
A per-site override removing EfficientCanvasRandomization leaves
CanvasRandomization in effect where it was enabled. These are the intended
outcomes: a case fails when the browser does something else.

## What a case checks

Every case runs its extraction twice and checks:
1. the outcome above, against the unprotected original of the same case;
2. that both extractions are identical;
3. for noise: every byte within 3 of the original (one of the two low bits
   flipped, possibly twice; scaled by 255/alpha for translucent pixels, whose
   noise is added before un-premultiplying), alpha unchanged where the layout
   has alpha, at least one byte changed; for lossy encodings, that the bytes
   differ;
4. for a 2d sub-rectangle read, that it matches the same region of a full
   read;
5. for a PNG chunk: the chunk is present and the decoded pixels are
   unchanged;
6. that encoded output decodes.
Video paths that encode the frames lossily (`VideoEncoder`, `MediaRecorder`,
a capture stream played in a `<video>`, `RTCPeerConnection`) are not tested:
their encoding loss is larger than the noise, and they take their frames from
the `VideoFrame` and capture stream tested above.
Separate tests compare runs with each other: the same first party gets the
same noise, other first parties, modes and containers different noise, a
reload the same noise, a key reset different noise, a service worker the
same noise as its page.

## The sweep and its representatives

Crossing every dimension gives billions of cases, most of which go through
the same code. The tests cross fully only the dimensions that interact, using
one representative for each group of values that share a code path, and test
the other values separately, with an assertion that they behave like their
representative.

Crossed in the sweep (`browser_canvas_core_*.js`): the configurations
Efficient only and CanvasRandomization only; the holders attached element,
adopted element, transferred element, OffscreenCanvas, and the three transfer
paths; the globals window, dedicated worker, `data:` worker, shared worker and
service worker; the contexts none, 2d, webgl2, webgpu and bitmaprenderer with
their options; all sinks; PNG and JPEG.

Represented, and why:
- **Both targets** behave like Efficient only, because Efficient takes
  precedence; `browser_canvas_config.js` checks it in every sink family
  through the shipped defaults, along with no target at all.
- **Private and container** only change the key: `browser_canvas_keys.js`.
- **Never attached, removed, shadow root, foreignObject** elements have the
  same owner document as an attached one; the adopted element stays because
  adoption changes it.
- **Nested and `blob:` workers** inherit their parent's cookie jar like a
  dedicated worker; the `data:` worker stays because it has an opaque origin.
- **WebGL1** shares every readback with WebGL2.
- **Context options** other than those crossed don't change the backing store
  in a way randomization depends on.
- **`createPattern` and `createImageBitmap`** read the source like
  `drawImage`.
- **Encodings**: under Efficient there are two classes, PNG (chunk) and the
  rest (unchanged); under CanvasRandomization every encoder gets the same
  noisy pixels, so PNG and one lossy format represent them.
- **Documents** are tested one sink per family each
  (`browser_canvas_documents_*.js`); documents that inherit the same way as a
  tested one (same first party, same creation path) only once.
- **Content, timing, permission, script origin** are each tested on their
  own around the sweep's defaults (complex content, after load, no
  permission, own script): `browser_canvas_lifecycle.js`,
  `browser_canvas_permissions.js`, `browser_canvas_exemptions.js`.
`browser_canvas_pinning.js` checks each represented value against its
representative, so the representatives can't silently stop being
representative.

The parts of the randomization that only depend on the data (noise bound,
alpha, early returns, determinism, key derivation) are tested directly in
`gtest/test_canvasrandomization.cpp`.

## Files

- `canvas_dimensions.js`: the dimensions, the rules above, the sweep and the
  expected outcomes.
- `canvas_cases.js`: draws and extracts a case in any page or worker.
- `canvas_oracle.js`: the checks.
- `head.js`: configurations, hosts, and running cases against their
  originals.
- `file_canvas_host*.{html,js}`: the page and worker bodies cases run in.
- `../mochitest_canvas/`: the sweep and the configuration, key, lifecycle,
  document, permission and exemption tests that don't need a private window,
  a container or chrome privileges, as plain mochitests, which also run on
  Android, where browser-chrome tests don't. They share the files above and
  leave out what the platform doesn't support (on Android, WebGPU and reading
  a canvas transferred to an OffscreenCanvas from the element side).
