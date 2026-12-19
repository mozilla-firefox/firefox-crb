/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { URL_REGEX } from "moz-src:///browser/components/aiwindow/ui/modules/UrlTokenizer.sys.mjs";

const HOST_PATTERN = /^https:\/\/\*\.([^/*:]+)\/\*$/;

/**
 * A generated widget's host permissions, one `https://*.<domain>/*` pattern
 * per registrable domain.
 */
export class WidgetHosts {
  /**
   * @param {string} site - a domain or URL
   * @returns {?string} the site's registrable domain, or null when it has none
   */
  static getDomain(site) {
    let url = URL.parse(site);
    if (!url?.hostname) {
      url = URL.parse(`https://${site}`);
    }
    try {
      return Services.eTLD.getBaseDomainFromHost(url?.hostname ?? "");
    } catch {
      return null;
    }
  }

  /**
   * @param {string} domain - a registrable domain
   * @returns {string} the domain's host pattern
   */
  static getPattern(domain) {
    return `https://*.${domain}/*`;
  }

  /**
   * @param {string} pattern - a host pattern
   * @returns {?string} the pattern's domain, or null when the pattern has
   *   another form
   */
  static getPatternDomain(pattern) {
    return HOST_PATTERN.exec(pattern)?.[1] ?? null;
  }

  /**
   * @param {string} prompt - what the user asks for
   * @returns {string[]} the host patterns of the prompt's links, in prompt
   *   order
   */
  static getPromptPatterns(prompt) {
    let patterns = new Set();
    for (let [url] of prompt.matchAll(URL_REGEX)) {
      let domain = WidgetHosts.getDomain(url);
      if (domain) {
        patterns.add(WidgetHosts.getPattern(domain));
      }
    }
    return [...patterns];
  }
}
