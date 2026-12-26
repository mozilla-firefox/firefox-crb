// META: global=window,dedicatedworker

// The alpha plane of an I420A VideoFrame must be used when it is drawn.

const kWidth = 4;
const kHeight = 2;
const kAlpha = [0, 64, 128, 255];
const kGray = 130;  // BT.709 limited range Y=128.

function makeI420AFrame(t) {
  const data = new Uint8Array([
    ...Array(kWidth * kHeight).fill(128),     // Y
    ...Array(kWidth * kHeight / 2).fill(128), // U and V
    ...kAlpha, ...kAlpha,                     // A
  ]);
  const frame = new VideoFrame(data, {
    format: 'I420A',
    codedWidth: kWidth,
    codedHeight: kHeight,
    timestamp: 0,
  });
  t.add_cleanup(() => frame.close());
  assert_equals(frame.format, 'I420A');
  return frame;
}

function verifyPixels(pixels, alphas) {
  for (let i = 0; i < kWidth * kHeight; ++i) {
    const alpha = alphas[i % kWidth];
    const [r, g, b, a] = pixels.slice(4 * i, 4 * i + 4);
    assert_equals(a, alpha, `alpha of pixel ${i}`);
    if (alpha) {
      for (const channel of [r, g, b]) {
        // Unpremultiplying loses precision for the lower alpha values.
        assert_approx_equals(channel, kGray, 4, `color of pixel ${i}`);
      }
    }
  }
}

function drawAndReadBack(source) {
  const ctx = new OffscreenCanvas(kWidth, kHeight).getContext('2d');
  ctx.drawImage(source, 0, 0);
  return ctx.getImageData(0, 0, kWidth, kHeight).data;
}

function uploadAndReadBack(source) {
  const gl = new OffscreenCanvas(kWidth, kHeight).getContext('webgl');
  assert_not_equals(gl, null, 'WebGL is available');
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
  gl.framebufferTexture2D(
      gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const pixels = new Uint8Array(kWidth * kHeight * 4);
  gl.readPixels(0, 0, kWidth, kHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  assert_equals(gl.getError(), gl.NO_ERROR);
  return pixels;
}

const kSources = {
  'VideoFrame': frame => frame,
  'cloned VideoFrame': (frame, t) => {
    const clone = frame.clone();
    t.add_cleanup(() => clone.close());
    return clone;
  },
  'ImageBitmap of a VideoFrame': frame => createImageBitmap(frame),
};

for (const [name, makeSource] of Object.entries(kSources)) {
  promise_test(async t => {
    const source = await makeSource(makeI420AFrame(t), t);
    verifyPixels(drawAndReadBack(source), kAlpha);
  }, `drawImage() of an I420A ${name} uses its alpha plane`);

  promise_test(async t => {
    const frame = makeI420AFrame(t);
    const discarded = new VideoFrame(frame, {alpha: 'discard'});
    t.add_cleanup(() => discarded.close());
    assert_equals(discarded.format, 'I420');
    const source = await makeSource(discarded, t);
    verifyPixels(drawAndReadBack(source), Array(kWidth).fill(255));
    verifyPixels(drawAndReadBack(frame), kAlpha);
  }, `drawImage() of an I420A ${name} with alpha discard is opaque`);
}

promise_test(async t => {
  verifyPixels(uploadAndReadBack(makeI420AFrame(t)), kAlpha);
}, 'texImage2D() of an I420A VideoFrame uses its alpha plane');
