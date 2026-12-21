/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/Literals.h"

#include "ds/LifoAlloc.h"
#include "jsapi-tests/tests.h"

using namespace js;

BEGIN_TEST(testLifoAlloc_largeChunksStopShortOfWholeMiB) {
  LifoAlloc alloc(4_KiB, js::MallocArena);

  size_t largeChunks = 0;
  size_t prevSize = alloc.computedSizeOfExcludingThis();
  while (alloc.computedSizeOfExcludingThis() < 32_MiB) {
    CHECK(alloc.alloc(1_KiB));
    size_t size = alloc.computedSizeOfExcludingThis();
    if (size != prevSize) {
      size_t chunkSize = size - prevSize;
      CHECK(malloc_good_buffer_size(chunkSize) == chunkSize);
      if (chunkSize >= 512_KiB) {
        largeChunks++;
      }
      prevSize = size;
    }
  }
  CHECK(largeChunks > 8);

  return true;
}
END_TEST(testLifoAlloc_largeChunksStopShortOfWholeMiB)
