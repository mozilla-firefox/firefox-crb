/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const CHROME_PREFIX = "chrome://";
// Must match the path the ai: protocol handler routes to this resolver.
const CHROME_PATH = "/_chrome/";

// Only styles and images are served from these, never scripts or pages.
const STYLE_AND_IMAGE_DIRECTORIES = [
  "branding/content/",
  "browser/content/aiwindow/assets/",
  "browser/skin/tabbrowser/",
  "global/skin/",
  "mozapps/skin/extensions/",
];
const STYLE_OR_IMAGE_FILE = /\.(css|svg)$/;

// Matches the AITab page and its Blocks, which are packaged flat among other
// components, and any other component named aitab*, such as aitab-tool-ui. All
// of them must be safe to expose to page content.
const AITAB_COMPONENT_PREFIX = "browser/content/aiwindow/components/aitab";
const AITAB_COMPONENT_FILE = /\.(css|mjs)$/;

const ALLOWED_FILES = new Set([
  // Smart Window UI the AITab page uses.
  "browser/content/aiwindow/ai-window-shared.css",
  "browser/content/aiwindow/components/ai-grouped-chip-container.css",
  "browser/content/aiwindow/components/ai-grouped-chip-container.mjs",
  "browser/content/aiwindow/components/smartwindow-chip.css",
  "browser/content/aiwindow/components/smartwindow-chip.mjs",
  "browser/content/aiwindow/components/smartwindow-panel-list.css",
  "browser/content/aiwindow/components/smartwindow-panel-list.mjs",
  "browser/content/aiwindow/components/tab-group-icon.css",
  "browser/content/aiwindow/components/tab-group-icon.mjs",
  "browser/content/aiwindow/modules/AITabUtils.mjs",
  "browser/content/urlbar/SmartbarMentionUtils.mjs",
  // Lit and the reusable components the AITab page uses.
  "global/content/elements/accesskey-check.mjs",
  "global/content/elements/auto-accesskey.mjs",
  "global/content/elements/moz-box-common.css",
  "global/content/elements/moz-box.tokens.css",
  "global/content/elements/moz-button.css",
  "global/content/elements/moz-button.mjs",
  "global/content/elements/moz-input-common.css",
  "global/content/elements/moz-label.css",
  "global/content/elements/moz-label.mjs",
  "global/content/elements/panel-item.css",
  "global/content/elements/panel-item.tokens.css",
  "global/content/elements/panel-list.css",
  "global/content/elements/panel-list.mjs",
  "global/content/elements/panel-list.tokens.css",
  "global/content/elements/styles-mixin.mjs",
  "global/content/lit-utils.mjs",
  "global/content/vendor/lit.all.mjs",
]);

const CHROME_URL = /chrome:\/\/[^\s"'`()<>\\]+/g;

/**
 * @param {string} path - A chrome URL without its "chrome://" prefix.
 * @returns {boolean} Whether it's in a directory styles and images are served
 *   from.
 */
function isInServedDirectory(path) {
  return STYLE_AND_IMAGE_DIRECTORIES.some(directory =>
    path.startsWith(directory)
  );
}

/**
 * Refuses any percent-encoding or .. segment, which a later decoding or
 * resolution could turn into a path outside an allowed directory, and any query
 * or fragment, which could hide the extension of the file that is served.
 *
 * @param {string} path - A chrome URL without its "chrome://" prefix.
 * @returns {boolean} Whether ai: pages may load the file.
 */
function isAllowed(path) {
  const couldLeaveDirectory =
    path.includes("%") || path.split("/").includes("..");
  const hasQueryOrFragment = path.includes("?") || path.includes("#");
  const isListedFile = ALLOWED_FILES.has(path);
  const isAITabComponent =
    path.startsWith(AITAB_COMPONENT_PREFIX) && AITAB_COMPONENT_FILE.test(path);
  const isServedStyleOrImage =
    isInServedDirectory(path) && STYLE_OR_IMAGE_FILE.test(path);

  return (
    !couldLeaveDirectory &&
    !hasQueryOrFragment &&
    (isListedFile || isAITabComponent || isServedStyleOrImage)
  );
}

/**
 * Leaves unmapped chrome: URLs as they are, so ai: documents can load them only
 * if web content can.
 *
 * @param {string} text - The source of a served script, stylesheet or SVG.
 * @returns {string} `text` with every allowed chrome: URL replaced by its
 *   root-relative /_chrome/ path.
 */
function rewrite(text) {
  return text.replace(CHROME_URL, url => {
    const path = url.slice(CHROME_PREFIX.length);
    // A URL built from a template is cut off before its file extension, so its
    // directory is enough here. Requesting it still checks the whole path.
    if (isAllowed(path) || isInServedDirectory(path)) {
      return CHROME_PATH + path;
    }
    return url;
  });
}

/**
 * Serves the chrome files AITab pages are built from to ai: origins, so that
 * ai: documents need no more access to chrome: URLs than web content has. A
 * file is served at ai://<host>/_chrome/<chrome path>, and the allowed chrome:
 * URLs in its scripts, stylesheets and images are rewritten to the same
 * location.
 */
export class AITabChromeResolver {
  QueryInterface = ChromeUtils.generateQI(["nsIAIChromeResolver"]);

  /**
   * Reads and rewrites the requested path on request.
   *
   * @param {string} path - The path of an ai: URL after /_chrome/, such
   *   as "global/content/elements/moz-button.mjs".
   * @returns {Promise<?Response>} The file with the content type of its
   *   chrome channel, or null when the handler should answer 404.
   */
  async resolve(path) {
    try {
      const { spec } = Services.io.newURI(CHROME_PREFIX + path);
      const chromePath = spec.slice(CHROME_PREFIX.length);
      if (!isAllowed(chromePath)) {
        return null;
      }

      const response = await fetch(spec);
      return new Response(rewrite(await response.text()), {
        headers: { "Content-Type": response.headers.get("Content-Type") },
      });
    } catch {
      // The path has no chrome file, or the file can't be read.
      return null;
    }
  }
}
