// META: global=window
// META: script=/webcodecs/utils.js
// META: variant=?opus
// META: variant=?vorbis

const CODEC = location.search.substring(1);

const MICROSECONDS_PER_SECOND = 1_000_000;
// A native rate of both codecs, so no resampling is involved.
const SAMPLE_RATE = 48000;
const BITRATE = 128000;
const INPUT_FRAMES = SAMPLE_RATE / 2;
const INPUT_DURATION_US = INPUT_FRAMES * MICROSECONDS_PER_SECOND / SAMPLE_RATE;


const TONE_HZ = [440, 660];

const SIGNALS = {
  'sine': {offset: 0, amplitude: 0.5},
};

// AudioData converts s16 to f32 by dividing by 32768.
const S16_SCALE = 32768;
const S16_MAX = 32767;

// Timestamps and durations are whole microseconds, each rounded from a sample
// count, so a timestamp plus a duration can be one off.
const ROUNDING_US = 1;

promise_setup(async () => {
  const support = await AudioEncoder.isConfigSupported(
      {codec: CODEC, sampleRate: SAMPLE_RATE, numberOfChannels: 1});
  assert_implements_optional(support.supported, `${CODEC} encoding`);
});

function signalValue(signal, channel, frame) {
  return signal.offset +
      signal.amplitude *
      Math.sin(2 * Math.PI * TONE_HZ[channel] * frame / SAMPLE_RATE);
}

function makeInput(signal, channels, format) {
  const planar = format.endsWith('-planar');
  const integer = format.startsWith('s16');
  const data = integer ? new Int16Array(INPUT_FRAMES * channels) :
                         new Float32Array(INPUT_FRAMES * channels);
  for (let c = 0; c < channels; c++) {
    for (let i = 0; i < INPUT_FRAMES; i++) {
      const value = signalValue(signal, c, i);
      data[planar ? c * INPUT_FRAMES + i : i * channels + c] =
          integer ? Math.min(Math.round(value * S16_SCALE), S16_MAX) : value;
    }
  }
  return new AudioData({
    format,
    sampleRate: SAMPLE_RATE,
    numberOfFrames: INPUT_FRAMES,
    numberOfChannels: channels,
    timestamp: 0,
    data,
  });
}

async function encode(t, config, input) {
  const chunks = [];
  let decoderConfig = null;
  const encoder = new AudioEncoder({
    output: (chunk, metadata) => {
      chunks.push(chunk);
      if (!decoderConfig && metadata?.decoderConfig) {
        decoderConfig = metadata.decoderConfig;
      }
    },
    error: t.unreached_func('encoder error'),
  });
  t.add_cleanup(() => {
    if (encoder.state != 'closed') {
      encoder.close();
    }
  });
  encoder.configure(config);
  encoder.encode(input);
  input.close();
  await encoder.flush();
  encoder.close();
  return {chunks, decoderConfig};
}

async function encodeSine(t) {
  const config = {
    codec: CODEC,
    sampleRate: SAMPLE_RATE,
    numberOfChannels: 1,
    bitrate: BITRATE,
  };
  const {chunks} = await encode(t, config, makeInput(SIGNALS['sine'], 1, 'f32'));
  assert_greater_than(chunks.length, 2, 'chunks');
  return chunks;
}

function assertEndsWhereNextStarts(chunks, i) {
  assert_approx_equals(
      chunks[i].timestamp + chunks[i].duration, chunks[i + 1].timestamp,
      ROUNDING_US,
      `chunk ${i} (timestamp ${chunks[i].timestamp}, duration ` +
      `${chunks[i].duration}) ends where chunk ${i + 1} starts`);
}

promise_test(async t => {
  const chunks = await encodeSine(t);
  for (let i = 1; i + 1 < chunks.length; i++) {
    assertEndsWhereNextStarts(chunks, i);
  }
}, `${CODEC}: every chunk after the first ends where the next one starts`);

promise_test(async t => {
  const chunks = await encodeSine(t);
  const total = chunks.reduce((sum, chunk) => sum + chunk.duration, 0);
  assert_greater_than_equal(total + chunks.length * ROUNDING_US,
                            INPUT_DURATION_US, 'sum of the chunk durations');
}, `${CODEC}: the chunk durations cover the input`);

// OpusHead (RFC 7845 section 5.1) stores the pre-skip, the encoder delay in
// 48 kHz samples, as a little-endian uint16 at this byte offset.
const OPUS_HEAD_PRE_SKIP_OFFSET = 10;
const OPUS_HEAD_RATE = 48000;

if (CODEC == 'opus') {
  promise_test(async t => {
    const config = {
      codec: CODEC,
      sampleRate: SAMPLE_RATE,
      numberOfChannels: 1,
      bitrate: BITRATE,
    };
    const {chunks, decoderConfig} =
        await encode(t, config, makeInput(SIGNALS['sine'], 1, 'f32'));
    const description = decoderConfig?.description;
    assert_implements_optional(description, 'OpusHead description');
    const head = ArrayBuffer.isView(description) ?
        new DataView(description.buffer, description.byteOffset,
                     description.byteLength) :
        new DataView(description);
    const delayUs = head.getUint16(OPUS_HEAD_PRE_SKIP_OFFSET, true) *
        MICROSECONDS_PER_SECOND / OPUS_HEAD_RATE;
    const last = chunks.at(-1);
    assert_less_than_equal(
        last.timestamp + last.duration - chunks[0].timestamp,
        INPUT_DURATION_US + delayUs + chunks.length * ROUNDING_US,
        'span of the chunks');
  }, `${CODEC}: the chunks end with the input`);
}
