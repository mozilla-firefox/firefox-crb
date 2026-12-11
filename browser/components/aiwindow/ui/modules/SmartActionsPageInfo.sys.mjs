/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * What a page is and the facts it declares, read on the device for each
 * browser's document.
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";
import { KINDS } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsKinds.sys.mjs";

/**
 * @import { StructuredMetadata } from "moz-src:///toolkit/components/pageextractor/PageExtractor.d.ts"
 * @import { StructuredMetadataReader } from "moz-src:///toolkit/components/pageextractor/StructuredMetadataReader.sys.mjs"
 */

const lazy = XPCOMUtils.declareLazy({
  StructuredMetadataReader:
    "moz-src:///toolkit/components/pageextractor/StructuredMetadataReader.sys.mjs",
});

/**
 * @param {StructuredMetadataReader} reader
 * @param {*} steps - A recipe's steps, which can be in sections.
 * @param {string} page - The page's URL without its fragment.
 * @returns {?string} #id of the first step on the page.
 */
export function stepsAnchor(reader, steps, page) {
  const pageUrl = URL.parse(page);
  return reader
    .objects(steps)
    .flatMap(step => [step, ...reader.objects(step.itemListElement)])
    .map(step => URL.parse(reader.resolveUrl(step.url) ?? ""))
    .find(
      url =>
        url?.hash.length > 1 &&
        url.origin == pageUrl?.origin &&
        url.pathname == pageUrl?.pathname
    )?.hash;
}

/**
 * A page's kind and the facts its kind reads. Labels built from them say only
 * what the toolbar's strings say.
 *
 * @typedef {object} PageInfo
 * @property {?string} kind - A key of KINDS.
 * @property {string} [steps] - #id of the first step, or text to jump to.
 */

/**
 * @param {StructuredMetadata} metadata - From the page, so untrusted.
 * @param {string} page - The page's URL without its fragment, from the parent
 *   rather than from what the page says.
 * @returns {PageInfo} What the page declares it is about: the one item of a
 *   kind that isn't part of another item, so not a paywall's subscription.
 *   A page listing several items of a kind is about none of them.
 */
export function declaredInfo(metadata, page) {
  const reader = new lazy.StructuredMetadataReader(metadata);
  for (const [kind, { types, facts }] of Object.entries(KINDS)) {
    const items = reader
      .findItems(...types)
      .filter(item => reader.depthOf(item) == 0);
    if (items.length == 1) {
      return { kind, ...facts?.(reader, items[0], page) };
    }
  }
  return { kind: null };
}

/**
 * What each browser's page declares, for the document and URL it was read
 * from, since a page like a bot check can be replaced at the same URL.
 *
 * @type {WeakMap<MozBrowser, {key: string, info: PageInfo}>}
 */
const declaredInfos = new WeakMap();

/**
 * @param {MozBrowser} browser
 * @returns {string} Which document and URL the browser shows.
 */
function declaredKey(browser) {
  return `${browser.innerWindowID} ${browser.currentURI.specIgnoringRef}`;
}

/**
 * @param {MozBrowser} browser
 * @param {(browser: MozBrowser) => void} onDeclared - See pageInfo.
 */
async function readDeclaredInfo(browser, onDeclared) {
  const key = declaredKey(browser);
  const page = browser.currentURI.specIgnoringRef;
  declaredInfos.set(browser, { key, info: { kind: null } });
  let info;
  try {
    info = declaredInfo(
      await browser.browsingContext.currentWindowGlobal
        .getActor("PageExtractor")
        .getStructuredMetadata(),
      page
    );
  } catch {
    // The page navigated or closed while it was read.
    return;
  }
  if (declaredInfos.get(browser).key == key && info.kind) {
    declaredInfos.set(browser, { key, info });
    onDeclared(browser);
  }
}

/**
 * @param {MozBrowser} browser
 * @param {(browser: MozBrowser) => void} onDeclared - Called once reading the
 *   page finds what it declares, which can change what this returns.
 * @returns {PageInfo} What the browser's page declares it is, once read.
 */
export function pageInfo(browser, onDeclared) {
  const uri = browser.currentURI;
  if (
    (!uri.schemeIs("http") && !uri.schemeIs("https")) ||
    !browser.browsingContext?.currentWindowGlobal
  ) {
    return { kind: null };
  }
  if (declaredInfos.get(browser)?.key != declaredKey(browser)) {
    readDeclaredInfo(browser, onDeclared);
  }
  return declaredInfos.get(browser).info;
}
