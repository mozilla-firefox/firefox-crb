# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

### Security errors reported to the Web Console.

## Variables:
##   $source (String) - URL of the content that attempted the load.
##   $target (String) - URL of the content that was blocked.

security-check-load-uri-error = Security Error: Content at { $source } may not load or link to { $target }.
security-check-same-origin-error = Security Error: Content at { $source } may not load data from { $target }.
security-external-data-error = Security Error: Content at { $source } attempted to load { $target }, but may not load external data when being used as an image.

## Variables:
##   $className (String) - Name of the class of the object.
##   $origin (String) - Origin of the content that attempted to create the wrapper.

security-create-wrapper-denied = Permission denied to create wrapper for object of class { $className }
security-create-wrapper-denied-for-origin = Permission denied for <{ $origin }> to create wrapper for object of class { $className }

## Mixed content.
##
## Variables:
##   $url (String) - URL of the insecure resource.

security-mixed-display-content-blocked = Blocked loading mixed display content “{ $url }”
security-mixed-active-content-blocked = Blocked loading mixed active content “{ $url }”
security-mixed-active-content-loaded = Loading mixed (insecure) active content “{ $url }” on a secure page
security-mixed-display-content-loaded = Loading mixed (insecure) display content “{ $url }” on a secure page
security-mixed-content-download-blocked = Blocked downloading insecure content “{ $url }”.

# Variables:
#   $url (String) - URL of the upgraded request.
#   $scheme (String) - The upgraded scheme (e.g. “https”).
security-mixed-content-auto-upgrade = Upgrading insecure display request ‘{ $url }’ to use ‘{ $scheme }’

## Cross-Origin Resource Sharing (CORS).
##
## Don't translate “Access-Control-Allow-Origin”, “Access-Control-Allow-Credentials”,
## “Access-Control-Allow-Methods”, “Access-Control-Allow-Headers”, “Origin” and “Authorization”.
##
## Variables:
##   $url (String) - URL of the blocked resource.

security-cors-disabled = Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at { $url }. (Reason: CORS disabled).
# Variables:
#   $status (String) - HTTP status code of the response (e.g. “404”).
security-cors-did-not-succeed = Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at { $url }. (Reason: CORS request did not succeed). Status code: { $status }.
# Used when the request failed without an HTTP response.
security-cors-did-not-succeed-without-status = Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at { $url }. (Reason: CORS request did not succeed).
security-cors-origin-header-not-added = Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at { $url }. (Reason: CORS header ‘Origin’ cannot be added).
security-cors-external-redirect-not-allowed = Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at { $url }. (Reason: CORS request external redirect not allowed).
security-cors-request-not-http = Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at { $url }. (Reason: CORS request not http).
# Variables:
#   $status (String) - HTTP status code of the response (e.g. “404”).
security-cors-missing-allow-origin = Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at { $url }. (Reason: CORS header ‘Access-Control-Allow-Origin’ missing). Status code: { $status }.
security-cors-multiple-allow-origin-not-allowed = Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at { $url }. (Reason: Multiple CORS header ‘Access-Control-Allow-Origin’ not allowed).
# Variables:
#   $allowedOrigin (String) - Value of the Access-Control-Allow-Origin header.
security-cors-allow-origin-not-matching-origin = Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at { $url }. (Reason: CORS header ‘Access-Control-Allow-Origin’ does not match ‘{ $allowedOrigin }’).
security-cors-not-supporting-credentials = Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at ‘{ $url }’. (Reason: Credential is not supported if the CORS header ‘Access-Control-Allow-Origin’ is ‘*’).
security-cors-method-not-found = Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at { $url }. (Reason: Did not find method in CORS header ‘Access-Control-Allow-Methods’).
security-cors-missing-allow-credentials = Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at { $url }. (Reason: expected ‘true’ in CORS header ‘Access-Control-Allow-Credentials’).
# Variables:
#   $status (String) - HTTP status code of the response (e.g. “404”).
security-cors-preflight-did-not-succeed = Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at { $url }. (Reason: CORS preflight response did not succeed). Status code: { $status }.
# Used when the preflight request failed without an HTTP response.
security-cors-preflight-did-not-succeed-without-status = Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at { $url }. (Reason: CORS preflight response did not succeed).
# Variables:
#   $method (String) - The invalid method token.
security-cors-invalid-allow-method = Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at { $url }. (Reason: invalid token ‘{ $method }’ in CORS header ‘Access-Control-Allow-Methods’).
# Variables:
#   $header (String) - The invalid header token.
security-cors-invalid-allow-header = Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at { $url }. (Reason: invalid token ‘{ $header }’ in CORS header ‘Access-Control-Allow-Headers’).
# Variables:
#   $header (String) - Name of the header that isn't allowed.
security-cors-missing-allow-header-from-preflight = Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at { $url }. (Reason: header ‘{ $header }’ is not allowed according to header ‘Access-Control-Allow-Headers’ from CORS preflight response).
security-cors-allow-header-from-preflight-deprecation = Cross-Origin Request Warning: The Same Origin Policy will disallow reading the remote resource at { $url } soon. (Reason: When the `Access-Control-Allow-Headers` is `*`, the `Authorization` header is not covered. To include the `Authorization` header, it must be explicitly listed in CORS header `Access-Control-Allow-Headers`).

## HTTP Strict Transport Security (HSTS).
##
## Don't translate “Strict-Transport-Security”, “max-age” or “includeSubDomains”.

security-hsts-unknown-error = Strict-Transport-Security: An unknown error occurred processing the header specified by the site.
security-hsts-could-not-parse-header = Strict-Transport-Security: The site specified a header that could not be parsed successfully.
security-hsts-no-max-age = Strict-Transport-Security: The site specified a header that did not include a ‘max-age’ directive.
security-hsts-multiple-max-ages = Strict-Transport-Security: The site specified a header that included multiple ‘max-age’ directives.
security-hsts-invalid-max-age = Strict-Transport-Security: The site specified a header that included an invalid ‘max-age’ directive.
security-hsts-multiple-include-subdomains = Strict-Transport-Security: The site specified a header that included multiple ‘includeSubDomains’ directives.
security-hsts-invalid-include-subdomains = Strict-Transport-Security: The site specified a header that included an invalid ‘includeSubDomains’ directive.
security-hsts-could-not-save-state = Strict-Transport-Security: An error occurred noting the site as a Strict-Transport-Security host.

## Insecure password fields.

security-insecure-password-on-page = Password fields present on an insecure (http://) page. This is a security risk that allows user login credentials to be stolen.
security-insecure-password-form-action = Password fields present in a form with an insecure (http://) form action. This is a security risk that allows user login credentials to be stolen.
security-insecure-password-on-iframe = Password fields present on an insecure (http://) iframe. This is a security risk that allows user login credentials to be stolen.

## Sandboxed iframes.
##
## Don't translate “allow-scripts”, “allow-same-origin”, “allow-top-navigation”,
## “allow-top-navigation-by-user-activation”, “sandbox” or “iframe”.

security-iframe-sandbox-allow-scripts-and-same-origin = An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can remove its sandboxing.
security-iframe-sandbox-allow-top-navigation-and-user-activation = An iframe which has both allow-top-navigation and allow-top-navigation-by-user-activation for its sandbox attribute will permit top navigations.
# Variables:
#   $url (String) - URL of the blocked download.
security-iframe-sandbox-download-blocked = Download of “{ $url }” was blocked because the triggering iframe has the sandbox flag set.
# Variables:
#   $url (String) - URL of the blocked navigation.
security-sandbox-custom-protocol-blocked = Blocked navigation to custom protocol “{ $url }” from a sandboxed context.

## Subresource Integrity (SRI).
##
## Don't translate “script” or “integrity”.

# Variables:
#   $token (String) - The invalid token found in the integrity attribute.
security-sri-malformed-hash = The script element has a malformed hash in its integrity attribute: “{ $token }”. The correct format is “<hash algorithm>-<hash value>”.
security-sri-invalid-length = The hash contained in the integrity attribute has the wrong length.
security-sri-invalid-base64 = The hash contained in the integrity attribute could not be decoded.
# Variables:
#   $algorithm (String) - The hash algorithm in use (e.g. “sha256”).
#   $url (String) - URL of the subresource.
#   $hash (String) - The computed hash value.
security-sri-integrity-mismatch = None of the “{ $algorithm }” hashes in the integrity attribute match the content of the subresource at “{ $url }”. The computed hash is “{ $hash }”.
# Variables:
#   $url (String) - URL of the subresource that can’t be protected using SRI.
security-sri-ineligible-resource = “{ $url }” is not eligible for integrity checks since it’s neither CORS-enabled nor same-origin.
# Variables:
#   $algorithm (String) - The unsupported hash algorithm found in the integrity attribute.
security-sri-unsupported-hash-algorithm = Unsupported hash algorithm in the integrity attribute: “{ $algorithm }”
security-sri-no-valid-metadata = The integrity attribute does not contain any valid metadata.

## Transport Layer Security (TLS).

# Don't translate “RC4”.
security-weak-cipher-suite = This site uses the cipher RC4 for encryption, which is deprecated and insecure.
security-deprecated-tls-version = This site uses a deprecated version of TLS. Please upgrade to TLS 1.2 or 1.3.

## Resources blocked because of their MIME type.
##
## Variables:
##   $url (String) - URL of the resource.
##   $mimeType (String) - MIME type of the resource (e.g. “text/plain”).

# Don't translate “X-Content-Type-Options: nosniff”.
security-mime-type-mismatch = The resource from “{ $url }” was blocked due to MIME type (“{ $mimeType }”) mismatch (X-Content-Type-Options: nosniff).
# Don't translate “X-Content-Type-Options” and “nosniff”.
# Variables:
#   $value (String) - Value of the X-Content-Type-Options header.
security-xcto-header-value-missing = X-Content-Type-Options header warning: value was “{ $value }”; did you mean to send “nosniff”?
# Don't translate “X-Content-Type-Options: nosniff”.
security-xcto-mime-type-missing = The resource from “{ $url }” was not rendered due to an unknown, incorrect or missing MIME type (X-Content-Type-Options: nosniff).
security-script-blocked-wrong-mime-type = Script from “{ $url }” was blocked because of a disallowed MIME type (“{ $mimeType }”).
security-script-loaded-wrong-mime-type = The script from “{ $url }” was loaded even though its MIME type (“{ $mimeType }”) is not a valid JavaScript MIME type.
# Don't translate “importScripts()”.
security-import-scripts-blocked-wrong-mime-type = Loading script from “{ $url }” with importScripts() was blocked because of a disallowed MIME type (“{ $mimeType }”).
security-worker-blocked-wrong-mime-type = Loading Worker from “{ $url }” was blocked because of a disallowed MIME type (“{ $mimeType }”).
security-module-blocked-wrong-mime-type = Loading module from “{ $url }” was blocked because of a disallowed MIME type (“{ $mimeType }”).
security-json-module-blocked-wrong-mime-type = Loading JSON module from “{ $url }” was blocked because of a disallowed MIME type (“{ $mimeType }”).
# Don't translate “file: URI”.
security-file-script-blocked-wrong-mime-type = Loading script from file: URI (“{ $url }”) was blocked because its MIME type (“{ $mimeType }”) is not a valid JavaScript MIME type.
security-extension-script-blocked-wrong-extension = Loading script with URI “{ $url }” was blocked because the file extension is not allowed.

## Navigations to data: URIs.
##
## Don't translate “data: URI”.
##
## Variables:
##   $url (String) - The blocked data: URI.

security-top-level-data-uri-navigation-blocked = Navigation to toplevel data: URI not allowed (Blocked loading of: “{ $url }”)
security-redirect-to-data-uri-blocked = Redirecting to data: URI not allowed (Blocked loading of: “{ $url }”)

##

# Don't translate “eval()”.
# Variables:
#   $location (String) - Location of the blocked eval() call.
security-browser-eval-restricted = eval() and eval-like uses are not allowed in the Parent Process or in System Contexts (Blocked usage in “{ $location }”)

## Clear-Site-Data.
##
## Don't translate “Clear-Site-Data”.

# Variables:
#   $type (String) - Type of data that was cleaned up (e.g. “cookies”).
security-clear-site-data-running = Clear-Site-Data header forced the clean up of “{ $type }” data.
# Variables:
#   $value (String) - The unknown value.
security-clear-site-data-unknown-value = Clear-Site-Data header found. Unknown value “{ $value }”.

## Reporting API.

security-reporting-header-invalid-json = Reporting Header: invalid JSON value received.
security-reporting-header-invalid-group-name = Reporting Header: invalid name for group.
# Variables:
#   $group (String) - Name of the group.
security-reporting-header-duplicate-group = Reporting Header: ignoring duplicated group named “{ $group }”.
# Variables:
#   $item (String) - Name of the item.
security-reporting-header-invalid-item = Reporting Header: ignoring invalid item named “{ $item }”.
# Variables:
#   $item (String) - Name of the item.
security-reporting-header-invalid-endpoint = Reporting Header: ignoring invalid endpoint for item named “{ $item }”.
# Variables:
#   $url (String) - The invalid endpoint URL.
#   $item (String) - Name of the item.
security-reporting-header-invalid-endpoint-url = Reporting Header: ignoring invalid endpoint URL “{ $url }” for item named “{ $item }”.

## Permissions Policy.

# Variables:
#   $feature (String) - Name of the feature.
security-permissions-policy-unsupported-feature = Permissions Policy: Skipping unsupported feature name “{ $feature }”.
# Variables:
#   $feature (String) - Name of the feature.
security-permissions-policy-empty-allow-list = Permissions Policy: Skipping empty allow list for feature: “{ $feature }”.
# Variables:
#   $value (String) - The unsupported value.
security-permissions-policy-unsupported-allow-value = Permissions Policy: Skipping unsupported allow value “{ $value }”.

## Referrer and Referrer Policy.

# Variables:
#   $limit (String) - Length limit of the referrer, in bytes.
#   $origin (String) - Origin of the referrer.
security-referrer-length-over-limit = HTTP Referrer header: Length is over “{ $limit }” bytes limit - stripping referrer header down to origin: “{ $origin }”
# Variables:
#   $limit (String) - Length limit of the referrer, in bytes.
#   $origin (String) - Origin of the referrer.
security-referrer-origin-length-over-limit = HTTP Referrer header: Length of origin within referrer is over “{ $limit }” bytes limit - removing referrer with origin “{ $origin }”.
# Don't translate “no-referrer-when-downgrade”, “origin-when-cross-origin” and “unsafe-url”.
# Variables:
#   $url (String) - URL of the request.
security-referrer-policy-relaxing-warning = Referrer Policy: Less restricted policies, including ‘no-referrer-when-downgrade’, ‘origin-when-cross-origin’ and ‘unsafe-url’, will be ignored soon for the cross-site request: { $url }
# Variables:
#   $policy (String) - The ignored referrer policy.
#   $url (String) - URL of the request.
security-referrer-policy-relaxing-ignored = Referrer Policy: Ignoring the less restricted referrer policy “{ $policy }” for the cross-site request: { $url }

## X-Frame-Options.
##
## Don't translate “X-Frame-Options”.
##
## Variables:
##   $value (String) - Value of the header.
##   $url (String) - URL of the frame.

security-x-frame-options-invalid = Invalid X-Frame-Options header was found when loading “{ $url }”: “{ $value }” is not a valid directive.
security-x-frame-options-deny = The loading of “{ $url }” in a frame is denied by “X-Frame-Options“ directive set to “{ $value }“.

## HTTPS-Only Mode and HTTPS-First.

# Variables:
#   $url (String) - URL of the upgraded request.
#   $scheme (String) - The upgraded scheme (e.g. “https”).
security-https-only-upgrade-request = Upgrading insecure request “{ $url }” to use “{ $scheme }”.
# Variables:
#   $url (String) - URL of the request.
security-https-only-exempt-request = Not upgrading insecure request “{ $url }” because it is exempt.
# Variables:
#   $url (String) - URL of the failed request.
#   $error (String) - Error code.
security-https-only-failed-request = Upgrading insecure request “{ $url }” failed. ({ $error })
# Variables:
#   $url (String) - URL of the failed request.
security-https-only-failed-downgrade-again = Upgrading insecure request “{ $url }” failed. Downgrading to “http” again.
# A speculative connection starts a TCP connection before a request for the
# URL is actually made, so that it’s ready when the request is submitted.
# Variables:
#   $url (String) - URL of the upgraded speculative connection.
#   $scheme (String) - The upgraded scheme (e.g. “https”).
security-https-only-upgrade-speculative-connection = Upgrading insecure speculative TCP connection “{ $url }” to use “{ $scheme }”.
# Variables:
#   $mechanism (String) - The mechanism that caused the upgrade (e.g. “HSTS”).
#   $url (String) - URL of the upgraded request.
#   $scheme (String) - The upgraded scheme (e.g. “https”).
security-secure-upgrade-request = { $mechanism }: Upgrading insecure request “{ $url }” to use “{ $scheme }”.
security-https-first-schemeless = Upgrading URL loaded in the address bar without explicit protocol scheme to use HTTPS.
# Variables:
#   $host (String) - Hostname for which an exception is added.
security-https-first-adding-exception = Adding exception to temporarily prevent further attempts to automatically load “http://{ $host }” securely.

##

# Don't translate “Sanitizer”, “allowElement()”, “attributes”, “removeAttributes” or “removeElements”.
security-sanitizer-allow-element-ignored = Sanitizer: Calling allowElement() with “attributes” or non-empty “removeAttributes” was ignored because of the global “removeElements” list.

## Integrity Policy.
##
## Don't translate “Report-Only”.

# Variables:
#   $url (String) - URL of the blocked script.
security-integrity-policy-script-blocked = The page’s settings blocked a script at { $url } from being loaded because it is missing integrity metadata.
# Variables:
#   $url (String) - URL of the blocked script.
security-integrity-policy-report-only-script-blocked = (Report-Only policy) The page’s settings would block a script at { $url } from being loaded because it is missing integrity metadata.
# Variables:
#   $url (String) - URL of the blocked stylesheet.
security-integrity-policy-stylesheet-blocked = The page’s settings blocked a stylesheet at { $url } from being loaded because it is missing integrity metadata.
# Variables:
#   $url (String) - URL of the blocked stylesheet.
security-integrity-policy-report-only-stylesheet-blocked = (Report-Only policy) The page’s settings would block a stylesheet at { $url } from being loaded because it is missing integrity metadata.

## Web Application Integrity, Consistency, and Transparency (WAICT).
##
## Don't translate “WAICT”.

# Variables:
#   $url (String) - URL of the resource.
#   $expected (String) - The expected hash, from the manifest.
#   $computed (String) - The computed hash.
security-waict-hash-mismatch = WAICT: The hash for resource “{ $url }” does not match. Expected “{ $expected }” but computed “{ $computed }”.
# Variables:
#   $url (String) - URL of the resource.
#   $hash (String) - The computed hash.
security-waict-resource-not-in-manifest = WAICT: The resource “{ $url }” with the computed hash “{ $hash }” was not found in the integrity manifest.
# Variables:
#   $header (String) - Value of the header.
security-waict-header-parse-error = WAICT: Failed to parse header “{ $header }”.
# Variables:
#   $header (String) - Value of the header.
#   $field (String) - Name of the field (e.g. “destinations”).
security-waict-header-field-parse-error = WAICT: Failed to parse { $field } in header “{ $header }”.
# Variables:
#   $header (String) - Value of the header.
security-waict-header-manifest-parse-error = WAICT: Failed to parse or missing manifest URL in header “{ $header }”.
# Variables:
#   $url (String) - URL of the manifest.
security-waict-manifest-fetch-url-parse-error = WAICT: Failed to parse manifest URL “{ $url }”.
# Variables:
#   $url (String) - URL of the manifest.
security-waict-manifest-fetch-error = WAICT: Failed to fetch integrity manifest from “{ $url }”.
security-waict-manifest-json-parse-error = WAICT: Failed to parse manifest JSON.
# Variables:
#   $url (String) - URL of the entry.
#   $hash (String) - The invalid hash.
security-waict-manifest-invalid-hash = WAICT: Entry “{ $url }” in manifest has an invalid hash “{ $hash }”.
# Variables:
#   $url (String) - URL of the entry.
security-waict-manifest-invalid-url = WAICT: Entry “{ $url }” in manifest is an invalid URL.
# Don't translate “any_hashes”.
# Variables:
#   $hash (String) - The invalid hash.
security-waict-manifest-invalid-any-hash = WAICT: Manifest has an invalid hash “{ $hash }” in “any_hashes”.

## Connection-Allowlist.
##
## Don't translate “Connection-Allowlist” and “Report-Only”.

# Variables:
#   $resource (String) - URL of the resource, or “webrtc”.
security-connection-allowlist-blocked = Connection-Allowlist: The page’s settings blocked { $resource }.
# Variables:
#   $resource (String) - URL of the resource, or “webrtc”.
security-connection-allowlist-report-only-blocked = Connection-Allowlist: (Report-Only policy) The page’s settings would block { $resource }.
# Variables:
#   $url (String) - URL of the redirected resource.
security-connection-allowlist-redirect-blocked = Connection-Allowlist: The page’s settings blocked a redirect of { $url }.
# Variables:
#   $url (String) - URL of the redirected resource.
security-connection-allowlist-report-only-redirect-blocked = Connection-Allowlist: (Report-Only policy) The page’s settings would block a redirect of { $url }.
