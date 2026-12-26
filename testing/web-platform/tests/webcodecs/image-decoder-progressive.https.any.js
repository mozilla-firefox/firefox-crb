// META: global=window,dedicatedworker
// META: script=/webcodecs/image-decoder-utils.js

async function fetchBytes(url) {
  const response = await fetch(url);
  return new Uint8Array(await response.arrayBuffer());
}

// Splits a JPEG before each start of scan marker, so that each chunk but the
// first completes one scan.
function splitScans(bytes) {
  const chunks = [];
  let start = 0;
  for (let i = 0; i < bytes.length - 1; ++i) {
    if (bytes[i] == 0xFF && bytes[i + 1] == 0xDA) {
      chunks.push(bytes.slice(start, i));
      start = i;
    }
  }
  chunks.push(bytes.slice(start));
  return chunks;
}

async function createDecoder(t, chunks, type) {
  assert_implements_optional(
      await ImageDecoder.isTypeSupported(type),
      `Optional codec ${type} not supported.`);
  let controller;
  const data = new ReadableStream({start: c => controller = c});
  const decoder = new ImageDecoder({data, type});
  // Closing before all of the data is sent rejects completed.
  decoder.completed.catch(() => {});
  t.add_cleanup(() => decoder.close());
  return {
    decoder,
    send(count = chunks.length) {
      chunks.splice(0, count).forEach(c => controller.enqueue(c));
      if (!chunks.length) {
        controller.close();
      }
    },
  };
}

async function createProgressiveDecoder(t) {
  const chunks = splitScans(await fetchBytes('four-colors.jpg'));
  assert_greater_than(chunks.length, 4, 'image has several scans');
  return createDecoder(t, chunks, 'image/jpeg');
}

function getPixels(image) {
  assert_equals(image.displayWidth, 320);
  assert_equals(image.displayHeight, 240);
  const ctx = new OffscreenCanvas(320, 240).getContext('2d');
  ctx.drawImage(image, 0, 0);
  verifyFourColorsImage(320, 240, ctx, null, true);
  return ctx.getImageData(0, 0, 320, 240).data;
}

function pixelsEqual(a, b) {
  return a.every((value, i) => value == b[i]);
}

promise_test(async t => {
  const {decoder, send} = await createProgressiveDecoder(t);

  send(3);
  const first = await decoder.decode({completeFramesOnly: false});
  assert_false(first.complete, 'first result is partial');
  assert_equals(first.image.timestamp, 0);
  assert_equals(first.image.duration, null);
  const firstPixels = getPixels(first.image);

  const secondPromise = decoder.decode({completeFramesOnly: false});
  send(1);
  const second = await secondPromise;
  assert_false(second.complete, 'second result is partial');
  getPixels(second.image);

  const lastPromise = decoder.decode({completeFramesOnly: false});
  send();
  let last = await lastPromise;
  while (!last.complete) {
    last = await decoder.decode({completeFramesOnly: false});
  }
  const lastPixels = getPixels(last.image);

  assert_true(
      pixelsEqual(getPixels(first.image), firstPixels),
      'partial image does not change');
  assert_false(
      pixelsEqual(firstPixels, lastPixels), 'partial image has less detail');

  const again = await decoder.decode({completeFramesOnly: false});
  assert_true(again.complete, 'result after completion is complete');
}, 'Progressive JPEG yields partial images when completeFramesOnly is false.');

promise_test(async t => {
  const {decoder, send} = await createProgressiveDecoder(t);

  const completePromise = decoder.decode({completeFramesOnly: true});
  let resolved = false;
  completePromise.then(() => resolved = true);

  send(3);
  const partial = await decoder.decode({completeFramesOnly: false});
  assert_false(partial.complete);
  assert_false(resolved, 'complete decode is still waiting');

  send();
  assert_true((await completePromise).complete);
}, 'Partial images do not resolve decodes with completeFramesOnly true.');

promise_test(async t => {
  const {decoder, send} = await createProgressiveDecoder(t);

  const promises = [
    decoder.decode({completeFramesOnly: false}),
    decoder.decode({completeFramesOnly: false}),
  ];
  let secondResolved = false;
  promises[1].then(() => secondResolved = true);

  send(3);
  assert_false((await promises[0]).complete);
  await new Promise(resolve => t.step_timeout(resolve, 100));
  assert_false(secondResolved, 'second decode waits for more detail');

  send(1);
  assert_false((await promises[1]).complete);
}, 'Each progressive decode waits for more detail than the last.');

promise_test(async t => {
  const bytes = await fetchBytes('/images/arrow-oriented-upright.jpg');
  const {decoder, send} = await createDecoder(
      t, [bytes.slice(0, bytes.length - 100), bytes.slice(bytes.length - 100)],
      'image/jpeg');

  const promise = decoder.decode({completeFramesOnly: false});
  send(1);
  await decoder.tracks.ready;
  await new Promise(resolve => t.step_timeout(resolve, 100));
  send();
  assert_true((await promise).complete);
}, 'Baseline JPEG only yields a complete image.');

promise_test(async t => {
  const bytes = await fetchBytes('four-colors-flip.gif');
  const middle = Math.floor(bytes.length / 2);
  const {decoder, send} = await createDecoder(
      t, [bytes.slice(0, middle), bytes.slice(middle)], 'image/gif');

  const promises = [0, 1].map(
      frameIndex => decoder.decode({frameIndex, completeFramesOnly: false}));
  send(1);
  await decoder.tracks.ready;
  send();
  const results = await Promise.all(promises);
  assert_true(results.every(r => r.complete), 'frames are complete');
  assert_array_equals(results.map(r => r.image.timestamp), [0, 30000]);
  assert_array_equals(results.map(r => r.image.duration), [30000, 40000]);
}, 'Animated GIF only yields complete images.');
