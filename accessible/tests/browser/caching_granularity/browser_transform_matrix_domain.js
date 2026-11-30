/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// CacheKey::TransformMatrix, CacheDomain::TransformMatrix
addAccessibleTask(
  `<div id="test" style="transform:translate(100px, 100px);"></div>`,
  async function (browser, docAcc) {
    let acc = findAccessibleChildByID(docAcc, "test");
    await testAttributeCachePresence(acc, "transform", () => {
      acc.getBounds({}, {}, {}, {});
    });
  },
  {
    topLevel: true,
    iframe: true,
    remoteIframe: true,
    cacheDomains: CacheDomain.None,
  }
);

// CacheDomain::TransformMatrix requires CacheDomain::Bounds: the matrix depends
// on the frame's size, so it is re-sent with bounds updates.
addAccessibleTask(
  `<div id="test" style="transform: rotate(180deg); width: 100px; height: 100px;"></div>`,
  async function (browser, docAcc) {
    let acc = findAccessibleChildByID(docAcc, "test");
    await verifyAttributeCached(acc, "transform");
    const oldTransform = acc.cache.getStringProperty("transform");

    await invokeContentTask(browser, [], () => {
      content.document.getElementById("test").style.height = "500px";
    });
    await untilCacheOk(
      () => acc.cache.getStringProperty("transform") != oldTransform,
      "transform is updated after a size change"
    );
  },
  {
    topLevel: true,
    iframe: true,
    remoteIframe: true,
    cacheDomains: CacheDomain.TransformMatrix,
  }
);
