/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  ExtensionActivityLog: "resource://gre/modules/ExtensionActivityLog.sys.mjs",
  WebRequest: "resource://gre/modules/WebRequest.sys.mjs",
});

var { parseMatchPatterns, DefaultMap } = ExtensionUtils;

XPCOMUtils.defineLazyPreferenceGetter(
  this,
  "nativeDispatchEnabled",
  "extensions.webRequest.native_dispatch",
  false
);

const MAX_HANDLER_BEHAVIOR_CHANGED_CALLS_PER_10_MINUTES = 20;
const TIME_10_MINUTES_IN_MS = 10 * 60 * 1000;

// The timestamp of handlerBehaviorChanged calls which weren't rejected,
// per extension id.
const handlerBehaviorChangedTimeStampsMap = new DefaultMap(() => []);

function clearOldTimeStamps(timestamps, now) {
  while (timestamps.length) {
    if (timestamps[0] < now - TIME_10_MINUTES_IN_MS) {
      timestamps.shift();
    } else {
      break;
    }
  }
}

function handlerBehaviorChangedCallAllowed(timestamps) {
  return timestamps.length < MAX_HANDLER_BEHAVIOR_CHANGED_CALLS_PER_10_MINUTES;
}

// The guts of a WebRequest event handler.  Takes care of converting
// |details| parameter when invoking listeners.
function registerEvent(extension, eventName, fire, filter, info) {
  // Whether events can go to the extension process over the native
  // dispatcher's channel (WebRequestNative.webidl) instead of the conduit.
  // All events of such a listener must use that channel, whether the parent
  // builds them in C++ or in WebRequest.sys.mjs, so that they arrive in
  // order. Event pages are excluded because their events must reset the idle
  // timer, extensions with container isolation because that check is not
  // native yet, and extensions watched by the activity log because it records
  // the events in the listener proxy of ExtensionParent.
  let staticEligible =
    extension.persistentBackground && !extension.userContextIsolation;
  let nativeEligible = () =>
    staticEligible && !ExtensionActivityLog.watchedIds.has(extension.id);
  let listener = data => {
    let event = data.serialize(eventName);
    if (nativeDispatchEnabled && nativeEligible() && fire.nativeTarget) {
      let urgent = !!event.urgentSend;
      delete event.urgentSend;
      let blocking =
        info2.includes("blocking") || info2.includes("asyncBlocking");
      let promise = WebRequest.dispatchClonedEvent(
        fire.nativeTarget,
        eventName,
        event,
        blocking,
        urgent
      );
      return blocking ? promise : undefined;
    }
    // If this is a blocking listener, the request is suspended until the event
    // listener responds. If there are multiple listeners, earlier listeners
    // can already resume the request and cancel/redirect as needed.
    // `fire.sync()` will wake up a background script if needed. Note that the
    // wakeup awaits ExtensionParent.browserPaintedPromise. In ext-proxy.js we
    // wake up even earlier to prevent system requests from getting stuck, but
    // here we do not because webRequest does not intercept system requests.
    return fire.sync(event);
  };

  let filter2 = {};
  if (filter.urls) {
    let perms = new MatchPatternSet([
      ...extension.allowedOrigins.patterns,
      ...extension.optionalOrigins.patterns,
    ]);

    filter2.urls = parseMatchPatterns(filter.urls);

    if (!perms.overlapsAll(filter2.urls)) {
      Cu.reportError(
        "The webRequest.addListener filter doesn't overlap with host permissions."
      );
    }
  }
  if (filter.types) {
    filter2.types = filter.types;
  }
  if (filter.tabId !== undefined) {
    filter2.tabId = filter.tabId;
  }
  if (filter.windowId !== undefined) {
    filter2.windowId = filter.windowId;
  }
  if (filter.incognito !== undefined) {
    filter2.incognito = filter.incognito;
  }

  let blockingAllowed =
    eventName == "onAuthRequired"
      ? extension.hasPermission("webRequestBlocking") ||
        extension.hasPermission("webRequestAuthProvider")
      : extension.hasPermission("webRequestBlocking");

  let info2 = [];
  if (info) {
    for (let desc of info) {
      if ((desc == "blocking" || desc == "asyncBlocking") && !blockingAllowed) {
        // This is usually checked in the child process (based on the API schemas, where these options
        // should be checked with the "webRequestBlockingPermissionRequired" postprocess property),
        // but it is worth to also check it here just in case a new webRequest has been added and
        // it has not yet using the expected postprocess property).
        Cu.reportError(
          "Using webRequest.addListener with the blocking option " +
            "requires the 'webRequestBlocking' permission."
        );
      } else {
        info2.push(desc);
      }
    }
  }

  let listenerDetails = {
    addonId: extension.id,
    policy: extension.policy,
    blockingAllowed,
    getNativeTarget: () => (nativeEligible() ? fire.nativeTarget : null),
  };
  WebRequest[eventName].addListener(listener, filter2, info2, listenerDetails);

  return {
    unregister: () => {
      WebRequest[eventName].removeListener(listener);
    },
    convert(_fire) {
      fire = _fire;
      if (nativeEligible() && fire.nativeTarget) {
        WebRequest.updateNativeListeners();
      }
    },
  };
}

function makeWebRequestEventAPI(context, event, extensionApi) {
  return new EventManager({
    context,
    module: "webRequest",
    event,
    extensionApi,
  }).api();
}

function makeWebRequestEventRegistrar(event) {
  return function ({ fire }, params) {
    // ExtensionAPIPersistent makes sure this function will be bound
    // to the ExtensionAPIPersistent instance.
    const { extension } = this;

    const [filter, extraInfoSpec] = params;

    return registerEvent(extension, event, fire, filter, extraInfoSpec);
  };
}

this.webRequest = class extends ExtensionAPIPersistent {
  primeListener(event, fire, params, isInStartup) {
    // During early startup if the listener does not use blocking we do not prime it.
    if (
      !isInStartup ||
      params[1]?.some(v => v === "blocking" || v === "asyncBlocking")
    ) {
      return super.primeListener(event, fire, params, isInStartup);
    }
  }

  PERSISTENT_EVENTS = {
    onBeforeRequest: makeWebRequestEventRegistrar("onBeforeRequest"),
    onBeforeSendHeaders: makeWebRequestEventRegistrar("onBeforeSendHeaders"),
    onSendHeaders: makeWebRequestEventRegistrar("onSendHeaders"),
    onHeadersReceived: makeWebRequestEventRegistrar("onHeadersReceived"),
    onAuthRequired: makeWebRequestEventRegistrar("onAuthRequired"),
    onBeforeRedirect: makeWebRequestEventRegistrar("onBeforeRedirect"),
    onResponseStarted: makeWebRequestEventRegistrar("onResponseStarted"),
    onErrorOccurred: makeWebRequestEventRegistrar("onErrorOccurred"),
    onCompleted: makeWebRequestEventRegistrar("onCompleted"),
  };

  getAPI(context) {
    return {
      webRequest: {
        onBeforeRequest: makeWebRequestEventAPI(
          context,
          "onBeforeRequest",
          this
        ),
        onBeforeSendHeaders: makeWebRequestEventAPI(
          context,
          "onBeforeSendHeaders",
          this
        ),
        onSendHeaders: makeWebRequestEventAPI(context, "onSendHeaders", this),
        onHeadersReceived: makeWebRequestEventAPI(
          context,
          "onHeadersReceived",
          this
        ),
        onAuthRequired: makeWebRequestEventAPI(context, "onAuthRequired", this),
        onBeforeRedirect: makeWebRequestEventAPI(
          context,
          "onBeforeRedirect",
          this
        ),
        onResponseStarted: makeWebRequestEventAPI(
          context,
          "onResponseStarted",
          this
        ),
        onErrorOccurred: makeWebRequestEventAPI(
          context,
          "onErrorOccurred",
          this
        ),
        onCompleted: makeWebRequestEventAPI(context, "onCompleted", this),
        getSecurityInfo: (requestId, options) => {
          options ??= {};
          return WebRequest.getSecurityInfo({
            id: requestId,
            policy: context.extension.policy,
            remoteTab: context.xulBrowser.frameLoader.remoteTab,
            options,
          });
        },
        handlerBehaviorChanged: () => {
          let timestamps = handlerBehaviorChangedTimeStampsMap.get(
            context.extension.id
          );

          const now = Date.now();
          clearOldTimeStamps(timestamps, now);
          if (!handlerBehaviorChangedCallAllowed(timestamps)) {
            context.extension.logger.warn(
              `The number of webRequest.handlerBehaviorChanged calls exceeds the limit: ${MAX_HANDLER_BEHAVIOR_CHANGED_CALLS_PER_10_MINUTES} calls per 10 minutes`
            );
            return;
          }
          timestamps.push(now);

          ChromeUtils.clearResourceCache({ target: "content" });
        },
      },
    };
  }
};
