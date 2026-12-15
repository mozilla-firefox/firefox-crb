// META: global=window

// After a decode() or an encode() fails, the codec processes no later request
// before the task that closes it runs. A later request stays queued, as it
// would while the codec is saturated, and the close drops it.

const DECODERS = [
  {
    Decoder: VideoDecoder,
    Chunk: EncodedVideoChunk,
    config: {codec: 'vp8', codedWidth: 64, codedHeight: 64},
  },
  {
    Decoder: AudioDecoder,
    Chunk: EncodedAudioChunk,
    config: {codec: 'opus', sampleRate: 48000, numberOfChannels: 2},
  },
];

// Resolves after the tasks queued so far have run.
function nextTask(t) {
  return new Promise(resolve => t.step_timeout(resolve, 0));
}

for (const {Decoder, Chunk, config} of DECODERS) {
  promise_test(async t => {
    const {supported} = await Decoder.isConfigSupported(config);
    assert_implements_optional(supported, `${config.codec} unsupported`);

    let error;
    const decoder = new Decoder({
      output: t.unreached_func('unexpected output'),
      error: e => {
        error = e;
      },
    });
    const queueSizes = [];
    decoder.ondequeue = () => queueSizes.push(decoder.decodeQueueSize);

    // A chunk without data fails as soon as the decoder processes it.
    decoder.configure(config);
    decoder.decode(new Chunk({type: 'key', timestamp: 0, data: new Uint8Array(0)}));
    decoder.decode(new Chunk({type: 'key', timestamp: 1, data: new Uint8Array(0)}));
    await promise_rejects_dom(t, 'EncodingError', decoder.flush());
    await nextTask(t);

    assert_equals(error?.name, 'EncodingError', 'error');
    assert_equals(decoder.state, 'closed', 'state');
    // The first dequeue event fires after the first chunk failed, while the
    // second chunk is still queued. The close drops it and fires the second.
    assert_array_equals(queueSizes, [1, 0], 'decodeQueueSize at each dequeue');
  }, `${Decoder.name}: a decode() after a failing one stays queued until the ` +
     'decoder closes');
}

promise_test(async t => {
  const config = {codec: 'opus', sampleRate: 48000, numberOfChannels: 2};
  const {supported} = await AudioEncoder.isConfigSupported(config);
  assert_implements_optional(supported, 'opus unsupported');

  // The encoder takes input only at the configured sample rate, so encoding
  // data at another rate fails.
  const otherSampleRate = 16000;
  const frames = 480;
  function encodeData(sampleRate, timestamp) {
    const data = new AudioData({
      format: 'f32',
      sampleRate,
      numberOfFrames: frames,
      numberOfChannels: config.numberOfChannels,
      timestamp,
      data: new Float32Array(frames * config.numberOfChannels),
    });
    encoder.encode(data);
    data.close();
  }

  let error;
  const encoder = new AudioEncoder({
    output: () => {},
    error: e => {
      error = e;
    },
  });
  encoder.configure(config);
  encodeData(otherSampleRate, 0);
  encodeData(config.sampleRate, 1);

  // Keep a task queued at all times, so script runs after the failure is found
  // and before the task that closes the encoder. A flush() call there makes the
  // encoder process its queue.
  const queueSizes = [];
  await new Promise(resolve => {
    window.onmessage = t.step_func(() => {
      if (encoder.state === 'closed') {
        resolve();
        return;
      }
      encoder.flush().catch(() => {});
      queueSizes.push(encoder.encodeQueueSize);
      window.postMessage(null, '*');
    });
    window.postMessage(null, '*');
  });

  assert_equals(error?.name, 'EncodingError', 'error');
  // The second encode() stays queued until the encoder closes.
  assert_false(queueSizes.includes(0), `encodeQueueSize: ${queueSizes}`);
}, 'AudioEncoder: an encode() after a failing one stays queued until the ' +
   'encoder closes');
