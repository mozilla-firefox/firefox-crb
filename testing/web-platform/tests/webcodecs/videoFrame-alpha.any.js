// META: global=window,dedicatedworker

function makeRGBACanvas() {
  let canvas = new OffscreenCanvas(32, 32, {alpha: true});
  let ctx = canvas.getContext('2d');

  // Opaque red quadrant.
  ctx.fillStyle = 'rgba(255, 0, 0, 255)';
  ctx.fillRect(0, 0, 16, 16);

  // Opaque blue quadrant.
  ctx.fillStyle = 'rgba(0, 255, 0, 255)';
  ctx.fillRect(16, 0, 16, 16);

  // Opaque green quadrant.
  ctx.fillStyle = 'rgba(0, 0, 255, 255)';
  ctx.fillRect(0, 16, 16, 16);

  // Remaining quadrant should be transparent black.
  return canvas;
}

function getPixel(ctx, x, y) {
  let data = ctx.getImageData(x, y, 1, 1).data;
  return data[0] * 2 ** 24 + data[1] * 2 ** 16 + data[2] * 2 ** 8 + data[3];
}

function verifyPicture(picture) {
  let canvas = new OffscreenCanvas(32, 32, {alpha: true});
  let ctx = canvas.getContext('2d');
  ctx.drawImage(picture, 0, 0);
  assert_equals(getPixel(ctx,  8,  8), 0xFF0000FF);
  assert_equals(getPixel(ctx, 24,  8), 0x00FF00FF);
  assert_equals(getPixel(ctx,  8, 24), 0x0000FFFF);
  assert_equals(getPixel(ctx, 24, 24), 0x00000000);
}

promise_test(async () => {
  let src = makeRGBACanvas();
  let frame = new VideoFrame(src, {alpha: 'keep', timestamp: 0});
  verifyPicture(frame);
  verifyPicture(await createImageBitmap(frame));
}, 'OffscreenCanvas source preserves alpha');

promise_test(async () => {
  let src = makeRGBACanvas().transferToImageBitmap();
  let frame = new VideoFrame(src, {alpha: 'keep', timestamp: 0});
  verifyPicture(frame);
  verifyPicture(await createImageBitmap(frame));
}, 'ImageBitmap source preserves alpha');

const kColor = [200, 100, 50];
const kAlphas = [255, 192, 128, 64];
const kWidth = 4;

function makeTranslucentFrame(format) {
  const [r, g, b] = kColor;
  const data = new Uint8Array(kWidth * kAlphas.length * 4);
  for (let y = 0; y < kAlphas.length; y++) {
    const pixel =
        format == 'BGRA' ? [b, g, r, kAlphas[y]] : [r, g, b, kAlphas[y]];
    for (let x = 0; x < kWidth; x++) {
      data.set(pixel, (y * kWidth + x) * 4);
    }
  }
  return new VideoFrame(data, {
    format,
    codedWidth: kWidth,
    codedHeight: kAlphas.length,
    timestamp: 0,
  });
}

function verifyTranslucentPicture(picture, description, isOpaque = false) {
  const canvas = new OffscreenCanvas(kWidth, kAlphas.length);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(picture, 0, 0);
  for (let y = 0; y < kAlphas.length; y++) {
    const actual = ctx.getImageData(1, y, 1, 1).data;
    const expected = [...kColor, isOpaque ? 255 : kAlphas[y]];
    // Allow for canvas premultiplication rounding.
    for (let i = 0; i < 4; i++) {
      assert_approx_equals(
          actual[i], expected[i], 3,
          `${description}: channel ${i} of the row with alpha ${kAlphas[y]}`);
    }
  }
}

for (const format of ['RGBA', 'BGRA']) {
  promise_test(async () => {
    const frame = makeTranslucentFrame(format);
    verifyTranslucentPicture(frame, 'drawImage(frame)');

    const clone = frame.clone();
    verifyTranslucentPicture(clone, 'drawImage(frame.clone())');
    clone.close();

    const copy = new VideoFrame(frame, {timestamp: 1});
    verifyTranslucentPicture(copy, 'drawImage(new VideoFrame(frame))');
    copy.close();

    verifyTranslucentPicture(
        await createImageBitmap(frame), 'createImageBitmap(frame)');
    verifyTranslucentPicture(
        await createImageBitmap(frame, {premultiplyAlpha: 'none'}),
        'createImageBitmap(frame, {premultiplyAlpha: "none"})');
    frame.close();
  }, `${format} buffer source with translucent pixels preserves colors`);

  promise_test(async () => {
    const frame = makeTranslucentFrame(format);
    const opaque = new VideoFrame(frame, {alpha: 'discard', timestamp: 1});
    frame.close();
    verifyTranslucentPicture(opaque, 'drawImage(frame)', true);
    verifyTranslucentPicture(
        await createImageBitmap(opaque), 'createImageBitmap(frame)', true);
    verifyTranslucentPicture(
        await createImageBitmap(opaque, {premultiplyAlpha: 'none'}),
        'createImageBitmap(frame, {premultiplyAlpha: "none"})', true);

    const clone = opaque.clone();
    opaque.close();
    verifyTranslucentPicture(clone, 'drawImage(frame.clone())', true);
    clone.close();
  }, `${format} buffer source with discarded alpha preserves colors`);

  promise_test(async () => {
    const frame = makeTranslucentFrame(format);
    const pixels = new Uint8Array(frame.allocationSize());
    await frame.copyTo(pixels);
    verifyTranslucentPicture(frame, 'drawImage(frame)');
    const pixelsAfterDraw = new Uint8Array(frame.allocationSize());
    await frame.copyTo(pixelsAfterDraw);
    frame.close();
    const expected = format == 'BGRA' ? [...kColor].reverse() : kColor;
    for (let y = 0; y < kAlphas.length; y++) {
      const offset = y * kWidth * 4;
      assert_array_equals(
          pixels.slice(offset, offset + 4), [...expected, kAlphas[y]],
          `row with alpha ${kAlphas[y]}`);
    }
    assert_array_equals(pixelsAfterDraw, pixels, 'after drawing');
  }, `copyTo() of a ${format} buffer source returns the original pixels`);

  promise_test(async () => {
    const frame = makeTranslucentFrame(format);
    // The bottom two rows.
    const top = kAlphas.length / 2;
    const cropped = new VideoFrame(frame, {
      visibleRect: {x: 0, y: top, width: kWidth, height: top},
      timestamp: 1,
    });
    frame.close();
    for (const premultiplyAlpha of ['default', 'none']) {
      const bitmap = await createImageBitmap(cropped, {premultiplyAlpha});
      const canvas = new OffscreenCanvas(kWidth, top);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      for (let y = 0; y < top; y++) {
        assert_array_approx_equals(
            ctx.getImageData(1, y, 1, 1).data, [...kColor, kAlphas[top + y]], 3,
            `premultiplyAlpha: ${premultiplyAlpha}, row ${y}`);
      }
    }
    cropped.close();
  }, `Cropped ${format} buffer source with translucent pixels preserves colors`);
}

function readTexImage(frame, premultiplyAlpha) {
  const canvas = new OffscreenCanvas(kWidth, kAlphas.length);
  const gl = canvas.getContext('webgl');
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiplyAlpha);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(
      gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const pixels = new Uint8Array(kWidth * kAlphas.length * 4);
  gl.readPixels(
      0, 0, kWidth, kAlphas.length, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  assert_equals(gl.getError(), gl.NO_ERROR, 'getError()');
  return pixels;
}

function verifyTexImage(frame, isOpaque = false) {
  for (const premultiplyAlpha of [false, true]) {
    const pixels = readTexImage(frame, premultiplyAlpha);
    for (let y = 0; y < kAlphas.length; y++) {
      const alpha = isOpaque ? 255 : kAlphas[y];
      const expected = premultiplyAlpha ?
          [...kColor.map(c => c * alpha / 255), alpha] :
          [...kColor, alpha];
      const description = `UNPACK_PREMULTIPLY_ALPHA_WEBGL=${premultiplyAlpha}`;
      for (let i = 0; i < 4; i++) {
        assert_approx_equals(
            pixels[y * kWidth * 4 + i], expected[i], 3,
            `${description}: channel ${i} of the row with alpha ${
                kAlphas[y]}`);
      }
    }
  }
}

test(() => {
  const frame = makeTranslucentFrame('RGBA');
  verifyTexImage(frame);
  frame.close();
}, 'texImage2D with an RGBA buffer source with translucent pixels');

test(() => {
  const frame = makeTranslucentFrame('RGBA');
  const opaque = new VideoFrame(frame, {alpha: 'discard', timestamp: 1});
  frame.close();
  verifyTexImage(opaque, true);
  opaque.close();
}, 'texImage2D with an RGBA buffer source with discarded alpha');
