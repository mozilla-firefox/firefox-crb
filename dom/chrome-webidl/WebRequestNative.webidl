/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The parts of webRequest that are implemented in C++, outside of
 * ChannelWrapper.
 */
[ChromeOnly, Exposed=Window]
namespace WebRequestNative {
  /**
   * Parent process: provides the tab and window ids of a <browser> element.
   * The result is cached per browser. updateTabData() adds or updates one
   * browser, and removeTabData() drops one, for example when its tab closes
   * or moves to another window.
   */
  undefined setTabDataProvider(WebRequestTabDataProvider? provider);

  undefined updateTabData(Element browser);

  undefined removeTabData(Element browser);

  /**
   * Parent process: the tab and window ids of the browser that the request
   * belongs to, found by the channel's browserId, or by the browserId of the
   * browsing context that the request is associated with (for requests from
   * workers). -1 if there is no such browser or it is not in a tab or window.
   */
  MozWebRequestTabData getTabData(ChannelWrapper channel);
};

dictionary MozWebRequestTabData {
  long long tabId = -1;
  long long windowId = -1;
};

callback WebRequestTabDataProvider = MozWebRequestTabData (Element browser);
