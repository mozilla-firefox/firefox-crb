/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const SCTAG_HEADER = 0xfff10000;
const SCTAG_TYPED_ARRAY_V1_UINT8_CLAMPED = 0xffff0108;
const SCTAG_DOM_IMAGEDATA = 0xffff8007;
const SCOPE_DIFFERENT_PROCESS = 2;

// Deserializes an ImageData with the given size, but always 4 bytes of data.
function deserializeImageData(width, height) {
  // Every [tag, data] pair is stored as a little-endian uint64.
  const words = [
    [SCTAG_HEADER, SCOPE_DIFFERENT_PROCESS],
    [SCTAG_DOM_IMAGEDATA, 0],
    [width, height],
    [SCTAG_TYPED_ARRAY_V1_UINT8_CLAMPED, 4],
    [0, 0],
  ].flatMap(([tag, data]) => [data, tag]);
  const bytes = new Uint8Array(new Uint32Array(words).buffer);

  const container = Cc[
    "@mozilla.org/docshell/structured-clone-container;1"
  ].createInstance(Ci.nsIStructuredCloneContainer);
  container.initFromBase64(btoa(String.fromCharCode(...bytes)));
  return container.deserializeToJsval();
}

add_task(function test_matching_size() {
  const imageData = deserializeImageData(1, 1);
  Assert.equal(imageData.width, 1);
  Assert.equal(imageData.height, 1);
  Assert.equal(imageData.data.length, 4);
});

add_task(function test_mismatched_size() {
  Assert.throws(() => deserializeImageData(2, 1), /DataCloneError/);
});

add_task(function test_overflowing_size() {
  // 0x40000001 * 4 is 4 when truncated to 32 bits.
  Assert.throws(() => deserializeImageData(0x40000001, 1), /DataCloneError/);
});
