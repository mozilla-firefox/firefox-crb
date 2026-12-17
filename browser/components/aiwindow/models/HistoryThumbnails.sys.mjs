/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  BackgroundPageThumbs: "resource://gre/modules/BackgroundPageThumbs.sys.mjs",
  PageThumbs: "resource://gre/modules/PageThumbs.sys.mjs",
  console: () =>
    console.createInstance({
      logModule: "HistoryThumbnails",
      maxLogLevelPref: "browser.smartwindow.conversation.logLevel",
    }),
  imageCaptureWidth: { pref: "browser.smartwindow.aitab.imageCaptureWidth" },
});

/**
 * Captures (or reuses a disk-cached) page thumbnail for an og:image URL and
 * returns a `moz-page-thumb://` URI, or null when there is no usable thumbnail.
 *
 * Uses BackgroundPageThumbs so captures are cached on disk and reused across
 * conversations. Must run in the parent process.
 *
 * @param {string} thumbnail an og:image url
 * @param {object} [options]
 * @param {number} [options.targetWidth] Capture width; PageThumbs' default when omitted.
 * @returns {Promise<string|null>}
 *   A `moz-page-thumb://` URI on success, or null when there was no thumbnail
 *   URL, the capture threw, or the cached file is the empty-failure marker.
 */
export async function captureThumbnail(thumbnail, { targetWidth } = {}) {
  if (!thumbnail) {
    return null;
  }

  try {
    await lazy.BackgroundPageThumbs.captureIfMissing(thumbnail, {
      isImage: true,
      backgroundColor: "#F9F9FA",
      settleWaitTime: 0,
      timeout: 10000,
      targetWidth,
    });
    return await getCachedThumbnail(thumbnail);
  } catch (err) {
    lazy.console.warn(`History image capture failed for ${thumbnail}`, err);
  }

  return null;
}

/**
 * @param {string} thumbnail - Thumbnail cache key.
 * @returns {Promise<string|null>} A `moz-page-thumb://` URI, or null without
 *   a usable file.
 */
async function getCachedThumbnail(thumbnail) {
  const file = await IOUtils.stat(
    lazy.PageThumbs.getThumbnailPath(thumbnail)
  ).catch(() => null);
  return file?.size ? lazy.PageThumbs.getThumbnailURL(thumbnail) : null;
}

/**
 * Captures an og:image for Smart Pages at their capture width on this display,
 * cached apart from the smaller thumbnails other callers use. When the capture
 * fails, falls back to a thumbnail already cached under the og:image URL.
 *
 * @param {string} thumbnail an og:image url
 * @param {number} [devicePixelRatio] Of the window the page renders in.
 * @returns {Promise<string|null>} As captureThumbnail.
 */
export async function captureAITabThumbnail(thumbnail, devicePixelRatio = 1) {
  const captureUrl = URL.parse(thumbnail);
  if (!captureUrl) {
    return null;
  }
  const targetWidth = Math.ceil(lazy.imageCaptureWidth * devicePixelRatio);
  // The fragment never reaches the network but gives the capture its own cache key.
  // eslint-disable-next-line no-restricted-syntax -- a cache key, not a Fluent ID
  const key = `aitab-w${targetWidth}`;
  captureUrl.hash = captureUrl.hash ? `${captureUrl.hash}&${key}` : key;
  return (
    (await captureThumbnail(captureUrl.href, { targetWidth })) ??
    getCachedThumbnail(thumbnail)
  );
}
