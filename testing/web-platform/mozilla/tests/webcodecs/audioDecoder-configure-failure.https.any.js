// META: global=window,dedicatedworker

// A Vorbis description holds the three Vorbis header packets. These bytes are
// not header packets, so the config passes the support check and the decoder
// fails when it is set up with it.
const VORBIS_CONFIG_WITH_INVALID_DESCRIPTION = {
  codec: 'vorbis',
  sampleRate: 48000,
  numberOfChannels: 2,
  description: new Uint8Array([1, 2, 3, 4]),
};

promise_test(async t => {
  const config = VORBIS_CONFIG_WITH_INVALID_DESCRIPTION;
  const support = await AudioDecoder.isConfigSupported(config);
  assert_true(support.supported, 'isConfigSupported()');

  let error;
  const decoder = new AudioDecoder({
    output: t.unreached_func('unexpected output()'),
    error: e => {
      error = e;
    },
  });
  decoder.configure(config);
  await promise_rejects_dom(t, 'NotSupportedError', decoder.flush());
  assert_equals(error?.name, 'NotSupportedError', 'error callback');
  assert_equals(decoder.state, 'closed', 'state');
}, 'A config that fails when the decoder is set up closes it with NotSupportedError');
