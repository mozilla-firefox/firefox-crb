/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/* import-globals-from readability/readability-0.4.2.js */
/* exported isAllowedArticleUrl, parseArticle */

// Class names to preserve in the readerized output. We preserve these class
// names so that rules in readerview.css can match them. This list is taken from desktop:
// https://searchfox.org/firefox-main/rev/58d2c916b7bc1944b9cf34f0d74ce909fbe73e65/toolkit/components/reader/ReaderMode.sys.mjs#17-28
const preservedClasses = [
  "caption",
  "emoji",
  "hidden",
  "invisible",
  "sr-only",
  "visually-hidden",
  "visuallyhidden",
  "wp-caption",
  "wp-caption-text",
  "wp-smiley",
];

function isAllowedArticleUrl(articleUrl) {
  try {
    let { protocol } = new URL(articleUrl);
    return protocol == "http:" || protocol == "https:";
  } catch (e) {
    return false;
  }
}

// Returns the parts of the article which reader view shows, or null if there is
// no article.
function parseArticle(doc) {
  let result = new Readability(doc, {
    classesToPreserve: preservedClasses,
  }).parse();
  if (!result) {
    return null;
  }
  let { title, byline, dir, content, length } = result;
  let language = doc.documentElement.getAttribute("lang") || "";
  return { title, byline, dir, content, length, language };
}
