/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/* global JSDOMParser */
/* import-globals-from readerview-parser.js */

// This background script is needed to update the current tab
// and activate reader view.

// Articles waiting for their reader page, which asks for them only once.
const articles = new Map();
const ARTICLE_LIFETIME_MS = 5 * 60 * 1000;

// Open while there are articles, so that this event page is not unloaded.
let keepAlivePort = null;

function storeArticle(id, article) {
  keepAlivePort ??= browser.runtime.connectNative("mozacReaderview");
  articles.set(id, article);
  // In case the reader page never asks for it.
  setTimeout(takeArticle, ARTICLE_LIFETIME_MS, id);
}

// The page's address can change after it loads (history.pushState), but its origin can't.
function isSameOrigin(url, otherUrl) {
  try {
    return new URL(url).origin == new URL(otherUrl).origin;
  } catch (e) {
    return false;
  }
}

function takeArticle(id) {
  let article = articles.get(id);
  articles.delete(id);
  if (!articles.size) {
    keepAlivePort?.disconnect();
    keepAlivePort = null;
  }
  return article;
}

browser.runtime.onMessage.addListener((message, sender) => {
  switch (message.action) {
    case "addSerializedDoc": {
      if (
        !isAllowedArticleUrl(message.url) ||
        !isSameOrigin(message.url, sender.url)
      ) {
        console.error("Invalid reader view article URL");
        return Promise.resolve();
      }
      try {
        // Parsing before returning means a later "getArticle" sees the result.
        let doc = new JSDOMParser().parse(message.doc, message.url);
        let article = parseArticle(doc);
        if (article) {
          storeArticle(message.id, article);
        }
      } catch (e) {
        console.error("Unable to prepare the article for reader view", e);
      }
      return Promise.resolve();
    }
    case "getArticle":
      return Promise.resolve(takeArticle(message.id));
    default:
      console.error(`Received unsupported action ${message.action}`);
      return false;
  }
});
