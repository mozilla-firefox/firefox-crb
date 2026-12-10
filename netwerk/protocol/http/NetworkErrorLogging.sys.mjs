/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// https://w3c.github.io/network-error-logging/#stale
const STALE_POLICY_AGE_SECONDS = 172800;

// Network errors that generate reports, with the predefined type they are
// reported as. The types are deliberately coarse, so that reports don't reveal
// more about the user's network (TLS interception, middleboxes, firewalls)
// than the server or the DNS operator can observe. Other errors, including
// requests blocked or cancelled by the client, don't generate reports.
const REPORTED_ERROR_TYPES = new Map([
  [Cr.NS_ERROR_UNKNOWN_HOST, "dns.name_not_resolved"],
  [Cr.NS_ERROR_NET_TIMEOUT, "tcp.failed"],
  [Cr.NS_ERROR_NET_TIMEOUT_EXTERNAL, "tcp.failed"],
  [Cr.NS_ERROR_CONNECTION_REFUSED, "tcp.failed"],
  [Cr.NS_ERROR_NET_RESET, "tcp.failed"],
  [Cr.NS_ERROR_NET_INTERRUPT, "tcp.failed"],
  [Cr.NS_ERROR_NET_INADEQUATE_SECURITY, "tls.failed"],
  [Cr.NS_ERROR_NET_PARTIAL_TRANSFER, "http.failed"],
  [Cr.NS_ERROR_NET_EMPTY_RESPONSE, "http.failed"],
  [Cr.NS_ERROR_CORRUPTED_CONTENT, "http.failed"],
  [Cr.NS_ERROR_INVALID_CONTENT_ENCODING, "http.failed"],
  [Cr.NS_ERROR_NET_HTTP3_PROTOCOL_ERROR, "http.failed"],
  [Cr.NS_ERROR_REDIRECT_LOOP, "http.response.redirect_loop"],
]);

function isTLSError(aStatus) {
  try {
    Cc["@mozilla.org/nss_errors_service;1"]
      .getService(Ci.nsINSSErrorsService)
      .getErrorClass(aStatus);
    return true;
  } catch (e) {
    return false;
  }
}

function safeGet(aGetter, aDefault) {
  try {
    return aGetter() ?? aDefault;
  } catch (e) {
    return aDefault;
  }
}

function responseStatus(aChannel) {
  return safeGet(() => aChannel.responseStatus, 0);
}

function remoteAddress(aChannel) {
  return safeGet(
    () => aChannel.QueryInterface(Ci.nsIHttpChannelInternal).remoteAddress,
    ""
  );
}

// https://w3c.github.io/network-error-logging/#dfn-succeed
function requestSucceeded(aChannel) {
  if (
    aChannel.status != Cr.NS_OK &&
    aChannel.status != Cr.NS_BINDING_REDIRECTED
  ) {
    return false;
  }
  let status = responseStatus(aChannel);
  return status > 0 && status < 400;
}

// https://w3c.github.io/network-error-logging/#predefined-network-error-types
// Returns null for failures that must not be reported. Exported for tests.
export function failureType(aChannel) {
  // Without connectivity, failures say nothing about the server.
  if (!Services.io.connectivity) {
    return null;
  }
  let type = REPORTED_ERROR_TYPES.get(aChannel.status);
  if (type) {
    return type;
  }
  if (
    aChannel.status == Cr.NS_OK ||
    aChannel.status == Cr.NS_BINDING_REDIRECTED
  ) {
    // The server responded with a 4xx or 5xx status code.
    return responseStatus(aChannel) ? "http.error" : null;
  }
  if (isTLSError(aChannel.status)) {
    return "tls.failed";
  }
  return null;
}

function typePhase(aType) {
  if (aType.startsWith("dns.")) {
    return "dns";
  }
  if (aType.startsWith("tcp.") || aType.startsWith("tls.")) {
    return "connection";
  }
  return "application";
}

function isProxied(aChannel) {
  let proxyInfo = safeGet(
    () => aChannel.QueryInterface(Ci.nsIProxiedChannel).proxyInfo,
    null
  );
  return !!proxyInfo && proxyInfo.type != "direct";
}

// Milliseconds between the start of the fetch and its completion.
function elapsedTime(aChannel) {
  let timed = safeGet(() => aChannel.QueryInterface(Ci.nsITimedChannel), null);
  let start = safeGet(() => timed?.asyncOpenTime, 0);
  if (!start) {
    return 0;
  }
  let end = safeGet(() => timed.responseEndTime, 0) || Date.now() * 1000;
  return Math.max(0, Math.round((end - start) / 1000));
}

// Parses a header as a JSON Field Value (draft-reschke-http-jfv) and returns
// the first member, or null on error.
function parseFirstJFVMember(aHeader) {
  try {
    let list = JSON.parse(`[${aHeader}]`);
    let item = list[0];
    if (item && typeof item == "object" && !Array.isArray(item)) {
      return item;
    }
  } catch (e) {}
  return null;
}

function isValidFraction(aValue) {
  return typeof aValue == "number" && aValue >= 0 && aValue <= 1;
}

/**
 * Implements the W3C Network Error Logging (NEL) specification
 * (https://w3c.github.io/network-error-logging/).
 */
export class NetworkErrorLogging {
  constructor() {
    Services.obs.addObserver(this, "reporting:purge-host");
    Services.obs.addObserver(this, "reporting:purge-all");
    Services.obs.addObserver(this, "clear-origin-attributes-data");
    Services.obs.addObserver(this, "xpcom-shutdown");
  }

  // https://w3c.github.io/network-error-logging/#policy-cache
  // Keyed by the origin followed by the origin attributes suffix of the
  // network partition key. Policies are only kept in memory.
  policyCache = new Map();

  observe(aSubject, aTopic, aData) {
    switch (aTopic) {
      case "reporting:purge-host":
        // Also clears subdomains of the host, and policies partitioned under
        // it.
        this.removePolicies(policy => {
          let hasRoot = host => {
            try {
              return !!host && Services.eTLD.hasRootDomain(host, aData);
            } catch (e) {
              return false;
            }
          };
          let site = "";
          try {
            site = ChromeUtils.getBaseDomainFromPartitionKey(
              policy.originAttributes.partitionKey
            );
          } catch (e) {}
          return hasRoot(policy.host) || hasRoot(site);
        });
        break;
      case "reporting:purge-all":
        this.policyCache.clear();
        break;
      case "clear-origin-attributes-data": {
        let pattern = JSON.parse(aData);
        this.removePolicies(policy =>
          ChromeUtils.originAttributesMatchPattern(
            policy.originAttributes,
            pattern
          )
        );
        break;
      }
      case "xpcom-shutdown":
        Services.obs.removeObserver(this, "reporting:purge-host");
        Services.obs.removeObserver(this, "reporting:purge-all");
        Services.obs.removeObserver(this, "clear-origin-attributes-data");
        Services.obs.removeObserver(this, "xpcom-shutdown");
        this.policyCache.clear();
        break;
    }
  }

  removePolicies(aPredicate) {
    for (let [cacheKey, policy] of this.policyCache) {
      if (aPredicate(policy)) {
        this.policyCache.delete(cacheKey);
      }
    }
  }

  // Returns the request's origin, as a principal, and the suffix of its network
  // partition key.
  // https://fetch.spec.whatwg.org/#determine-the-network-partition-key
  static requestOriginAndKey(aChannel) {
    let principal =
      Services.scriptSecurityManager.getChannelURIPrincipal(aChannel);
    let originAttributes =
      Services.io.originAttributesForNetworkState(aChannel);
    let key = ChromeUtils.originAttributesToSuffix(originAttributes);
    return { principal, originAttributes, key };
  }

  static cacheKey(aKey, aPrincipal) {
    return aPrincipal.originNoSuffix + aKey;
  }

  // https://w3c.github.io/network-error-logging/#process-policy-headers
  registerPolicy(aChannel) {
    let { principal, originAttributes, key } =
      NetworkErrorLogging.requestOriginAndKey(aChannel);

    // 1. Abort these steps if any of the following conditions are true:
    // 1.1 The result of executing the "Is origin potentially trustworthy?" algorithm on request's origin is not Potentially Trustworthy.
    if (!principal.isOriginPotentiallyTrustworthy) {
      return;
    }

    // Reporting endpoints are never stored for private browsing, so a policy
    // would be unusable there.
    if (originAttributes.privateBrowsingId) {
      return;
    }

    // 4. Let header be the value of the response header whose name is NEL.
    let headers = [];
    aChannel.getOriginalResponseHeader("NEL", {
      QueryInterface: ChromeUtils.generateQI(["nsIHttpHeaderVisitor"]),
      visitHeader: (aHeader, aValue) => {
        headers.push(aValue);
      },
    });

    // 1.2 response does not contain a response header whose name is NEL.
    if (!headers.length) {
      return;
    }

    // 2. Let origin be request's origin.
    // 3. Let key be the result of calling determine the network partition key.
    let cacheKey = NetworkErrorLogging.cacheKey(key, principal);

    // 5. Let list be the result of executing the algorithm defined in Section
    //    4 of [HTTP-JFV] on header. If that algorithm results in an error, or
    //    if list is empty, abort these steps.
    // 6. Let item be the first element of list.
    let item = parseFirstJFVMember(headers.join(","));
    if (!item) {
      return;
    }

    // 7. If item has no member named max_age, or that member's value is not a
    //    number, abort these steps.
    if (
      typeof item.max_age != "number" ||
      !Number.isFinite(item.max_age) ||
      item.max_age < 0
    ) {
      return;
    }

    // 8. If the value of item's max_age member is 0, then remove any NEL
    //    policy from the policy cache whose origin is origin, and skip the
    //    remaining steps.
    if (item.max_age == 0) {
      this.policyCache.delete(cacheKey);
      return;
    }

    // 9. If item has no member named report_to, or that member's value is not
    //    a string, abort these steps.
    if (typeof item.report_to != "string" || !item.report_to) {
      return;
    }

    // 10. If item has a member named success_fraction, whose value is not a
    //     number in the range 0.0 to 1.0, inclusive, abort these steps.
    if ("success_fraction" in item && !isValidFraction(item.success_fraction)) {
      return;
    }

    // 11. If item has a member named failure_fraction, whose value is not a
    //     number in the range 0.0 to 1.0, inclusive, abort these steps.
    if ("failure_fraction" in item && !isValidFraction(item.failure_fraction)) {
      return;
    }

    // 12. Let policy be a new NEL policy whose properties are set as follows:
    let ipAddress = remoteAddress(aChannel);
    if (!ipAddress) {
      return;
    }

    let policy = {
      ip_address: ipAddress,
      origin: principal.originNoSuffix,
      host: principal.host,
      originAttributes,
      subdomains: item.include_subdomains === true,
      group: item.report_to,
      ttl: item.max_age,
      creation: Date.now(),
      successful_sampling_rate: item.success_fraction ?? 0.0,
      failure_sampling_rate: item.failure_fraction ?? 1.0,
    };

    // 13. If there is already an entry in the policy cache for (key, origin),
    //     replace it with policy; otherwise, insert policy into the policy
    //     cache for (key, origin).
    this.policyCache.set(cacheKey, policy);
  }

  // https://w3c.github.io/network-error-logging/#expired
  static policyExpired(aPolicy) {
    return (Date.now() - aPolicy.creation) / 1_000 > aPolicy.ttl;
  }

  // https://w3c.github.io/network-error-logging/#choose-a-policy-for-a-request
  choosePolicyForRequest(aPrincipal, aKey) {
    // 3. If there is an entry in the policy cache for (key, origin):
    let cacheKey = NetworkErrorLogging.cacheKey(aKey, aPrincipal);
    let policy = this.policyCache.get(cacheKey);
    // 3.2. If policy is not expired, return it.
    if (policy && !NetworkErrorLogging.policyExpired(policy)) {
      return { policy, cacheKey };
    }

    // 4. For each parent origin that is a superdomain match of origin:
    let principal = aPrincipal;
    while ((principal = principal.nextSubDomainPrincipal)) {
      cacheKey = NetworkErrorLogging.cacheKey(aKey, principal);
      policy = this.policyCache.get(cacheKey);
      // 4.1.2. If policy is not expired, and its subdomains flag is include,
      //        return it.
      if (
        policy &&
        policy.subdomains &&
        !NetworkErrorLogging.policyExpired(policy)
      ) {
        return { policy, cacheKey };
      }
    }

    // 5. Return no policy.
    return {};
  }

  // https://w3c.github.io/network-error-logging/#generate-a-network-error-report
  generateNELReport(aChannel) {
    // A request must not result in a network request when offline.
    if (Services.io.offline) {
      return null;
    }

    let { principal, key } = NetworkErrorLogging.requestOriginAndKey(aChannel);

    // 1. If the result of executing the "Is origin potentially trustworthy?"
    //    algorithm on request's origin is not Potentially Trustworthy, return
    //    null.
    if (!principal.isOriginPotentiallyTrustworthy) {
      return null;
    }

    // 3. Let policy be the result of executing 5.1 Choose a policy for a
    //    request on request. If policy is no policy, return null.
    let { policy, cacheKey } = this.choosePolicyForRequest(principal, key);
    if (!policy) {
      return null;
    }

    let succeeded = requestSucceeded(aChannel);
    let type = succeeded ? "ok" : failureType(aChannel);
    if (!type) {
      return null;
    }
    let phase = succeeded ? "application" : typePhase(type);

    // With a proxy, the client can't tell whether a failure after DNS
    // resolution was caused by the server or by the proxy.
    let proxied = isProxied(aChannel);
    if (proxied && !succeeded && phase != "dns") {
      return null;
    }

    // 4. Determine the active sampling rate for this request.
    let samplingRate = succeeded
      ? policy.successful_sampling_rate
      : policy.failure_sampling_rate;

    // 5. Decide whether or not to report on this request.
    if (Math.random() >= samplingRate) {
      return null;
    }

    // 6. Let report body be a new ECMAScript object with the following
    //    properties:
    let report_body = {
      sampling_fraction: samplingRate,
      elapsed_time: elapsedTime(aChannel),
      phase,
      type,
    };

    // 7. If report body's phase property is not dns, append the following
    //    properties to report body: server_ip, protocol.
    // The address the client connected to reflects the user's view of DNS and
    // their network (resolver, proxy, sinkhole), so it is never reported.
    if (phase != "dns") {
      report_body.server_ip = "";
      report_body.protocol = safeGet(() => aChannel.protocolVersion, "");
    }

    // 8. If report body's phase property is not dns or connection, append the
    //    following properties to report body: referrer, method, status_code.
    if (phase != "dns" && phase != "connection") {
      report_body.referrer = safeGet(
        () => aChannel.referrerInfo?.computedReferrerSpec,
        ""
      );
      report_body.method = aChannel.requestMethod;
      report_body.status_code = responseStatus(aChannel);
    }

    // 9. If origin is not equal to policy's origin, policy's subdomains flag
    //    is include, and report body's phase property is not dns, return null.
    if (
      principal.originNoSuffix != policy.origin &&
      policy.subdomains &&
      phase != "dns"
    ) {
      return null;
    }

    // 10. If report body's phase property is not dns, and report body's
    //     server_ip property is non-empty and not equal to policy's received
    //     IP address:
    // The address is not reported, but is still compared.
    let serverIp = remoteAddress(aChannel);
    if (phase != "dns" && serverIp && serverIp != policy.ip_address) {
      report_body.phase = "dns";
      report_body.type = "dns.address_changed";
      delete report_body.status_code;
      delete report_body.elapsed_time;
      delete report_body.method;
      delete report_body.referrer;
    }

    // 11. If policy is stale, then delete policy from the policy cache.
    if ((Date.now() - policy.creation) / 1_000 > STALE_POLICY_AGE_SECONDS) {
      this.policyCache.delete(cacheKey);
    }

    // https://w3c.github.io/network-error-logging/#deliver-a-network-report
    // 1. Let url be request's URL.
    // 2. Clear url's fragment.
    let uriMutator = aChannel.URI.mutate().setRef("");
    // 3. If report body's phase property is dns or connection:
    //    Clear url's path and query.
    if (report_body.phase == "dns" || report_body.phase == "connection") {
      uriMutator.setPathQueryRef("");
    }
    if (aChannel.URI.hasUserPass) {
      uriMutator.setUserPass("");
    }
    let url = uriMutator.finalize().spec;

    // 4. Generate a network report. nsHttpChannel queues it for delivery
    //    through ReportDeliver.
    return {
      body: JSON.stringify(report_body),
      group: policy.group,
      url,
    };
  }

  QueryInterface = ChromeUtils.generateQI([
    "nsINetworkErrorLogging",
    "nsIObserver",
  ]);
}
