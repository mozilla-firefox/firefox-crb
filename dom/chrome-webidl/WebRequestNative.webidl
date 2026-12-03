/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The parts of webRequest that are implemented in C++, outside of
 * ChannelWrapper, including native event dispatch: the parent process
 * registers the listeners of eligible extensions here, and their events are
 * sent to the WebExtension process without running parent process JS.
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

  /**
   * Parent process: replaces the native listeners for `eventName`. An empty
   * list disables native dispatch for that event. Listeners run in list
   * order.
   */
  [Throws]
  undefined setListeners(ByteString eventName,
                         sequence<MozWebRequestNativeListener> listeners);

  /**
   * Parent process: whether WebRequest.sys.mjs handles http-on-before-connect
   * (for onBeforeSendHeaders listeners). If so, it asks for native
   * onSendHeaders with dispatchChannelEvent once its changes are applied;
   * otherwise the native dispatcher sends onSendHeaders itself.
   */
  undefined setSendHeadersFromJS(boolean fromJS);

  /**
   * Parent process: sends a native event for `channel` now.
   */
  [Throws]
  undefined dispatchChannelEvent(ChannelWrapper channel, ByteString eventName);

  /**
   * Parent process: the key that ExtensionDocumentId uses to map inner
   * window ids to documentId UUIDs.
   */
  [Throws]
  undefined setDocumentIdKey(sequence<octet> key);

  /**
   * Parent process: sends an event built by WebRequest.sys.mjs to a listener
   * in the WebExtension process, over the same channel as native events, so
   * that events arrive in order. Resolves with the listener result, or
   * undefined.
   */
  [Throws]
  Promise<any> dispatchClonedEvent(MozWebRequestNativeTarget target,
                                   ByteString eventName, any details,
                                   boolean wantsReply, boolean urgent);

  /**
   * WebExtension process: receives batches of events. Each event's details
   * are either native (`detailsIndex`, see nativeListenerArgs()), or
   * `clonedDetails[clonedIndex]` for events sent with dispatchClonedEvent.
   */
  undefined setBatchHandler(WebRequestNativeBatchHandler? handler);

  /**
   * WebExtension process: during a batch handler call, creates the listener
   * arguments, [details], for the native details at `detailsIndex`, in the
   * realm of `scope`.
   */
  [Throws]
  object nativeListenerArgs(long detailsIndex, object scope);

  /**
   * WebExtension process: reports the listener result for an event with
   * native details and a non-zero eventId. Must be called once per such
   * event. Results are sent to the parent in batches.
   */
  undefined respond(unsigned long long eventId, optional any result);

  /**
   * WebExtension process: like respond(), for events with cloned details.
   * Throws if the result cannot be cloned, without responding.
   */
  [Throws]
  undefined respondCloned(unsigned long long eventId, optional any result);
};

dictionary MozWebRequestNativeListener {
  required WebExtensionPolicy policy;

  MozRequestFilter filter = {};

  long long? tabId = null;
  long long? windowId = null;

  boolean blocking = false;

  /**
   * Whether the listener asked for response or request headers.
   */
  boolean responseHeaders = false;
  boolean requestHeaders = false;

  /**
   * For parent process listeners that only exist to make matching channels
   * traceable (see ChannelWrapper.registerTraceableChannel). No event is
   * sent, and the target fields below are ignored.
   */
  boolean registerTraceableOnly = false;

  /**
   * The extension context that registered the listener. Required unless
   * registerTraceableOnly is set.
   */
  WindowGlobalParent windowGlobal;
  ByteString childId = "";
  double listenerId = 0;
};

dictionary MozWebRequestNativeTarget {
  required WindowGlobalParent windowGlobal;
  required ByteString childId;
  required double listenerId;
};

dictionary MozWebRequestNativeEvent {
  required ByteString childId;
  required double listenerId;
  required ByteString eventName;
  // Zero if no reply is wanted.
  required unsigned long long eventId;
  long detailsIndex = -1;
  long clonedIndex = -1;
};

callback WebRequestNativeBatchHandler = undefined (
    sequence<MozWebRequestNativeEvent> events, sequence<any> clonedDetails);

dictionary MozWebRequestTabData {
  long long tabId = -1;
  long long windowId = -1;
};

callback WebRequestTabDataProvider = MozWebRequestTabData (Element browser);
