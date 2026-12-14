# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

### Content Security Policy (CSP) messages reported to the Web Console.
###
### Don't translate:
###   - CSP directives, keywords and sources, such as “default-src”,
###     “require-trusted-types-for”, “'unsafe-eval'” or “'strict-dynamic'”,
###     including the single quotes around them.
###   - “Content-Security-Policy”, and “Report-Only” in “(Report-Only policy)”,
###     which refers to the Content-Security-Policy-Report-Only header.
###   - The feature names “Trusted Types” and “WebAssembly”.

# Prefix added to all the other messages in this file. Only adapt the spacing
# around the colon.
# Variables:
#   $message (String) - The message being prefixed.
csp-message-prefix = Content-Security-Policy: { $message }

## Variables:
##   $directive (String) - The directive that has been violated, including its value (e.g. “script-src 'self'”).
##   $effectiveDirective (String) - Name of the directive that applies to the blocked content (e.g. “script-src-elem”).
##   $hash (String) - SHA-256 hash of the blocked content.

csp-inline-style-violation = The page’s settings blocked an inline style ({ $effectiveDirective }) from being applied because it violates the following directive: “{ $directive }”. Consider using a hash ('sha256-{ $hash }', requires 'unsafe-hashes' for style attributes) or a nonce.
csp-report-only-inline-style-violation = (Report-Only policy) The page’s settings would block an inline style ({ $effectiveDirective }) from being applied because it violates the following directive: “{ $directive }”. Consider using a hash ('sha256-{ $hash }', requires 'unsafe-hashes' for style attributes) or a nonce.
csp-inline-script-violation = The page’s settings blocked an inline script ({ $effectiveDirective }) from being executed because it violates the following directive: “{ $directive }”. Consider using a hash ('sha256-{ $hash }') or a nonce.
csp-report-only-inline-script-violation = (Report-Only policy) The page’s settings would block an inline script ({ $effectiveDirective }) from being executed because it violates the following directive: “{ $directive }”. Consider using a hash ('sha256-{ $hash }') or a nonce.
csp-event-handler-violation = The page’s settings blocked an event handler ({ $effectiveDirective }) from being executed because it violates the following directive: “{ $directive }”. Consider using a hash ('sha256-{ $hash }') together with 'unsafe-hashes'.
csp-report-only-event-handler-violation = (Report-Only policy) The page’s settings would block an event handler ({ $effectiveDirective }) from being executed because it violates the following directive: “{ $directive }”. Consider using a hash ('sha256-{ $hash }') together with 'unsafe-hashes'.

## Variables:
##   $directive (String) - The directive that has been violated, including its value (e.g. “script-src 'self'”).
##   $effectiveDirective (String) - Name of the directive that applies to the blocked content (e.g. “script-src”).

csp-eval-violation = The page’s settings blocked a JavaScript eval ({ $effectiveDirective }) from being executed because it violates the following directive: “{ $directive }” (Missing 'unsafe-eval')
csp-report-only-eval-violation = (Report-Only policy) The page’s settings would block a JavaScript eval ({ $effectiveDirective }) from being executed because it violates the following directive: “{ $directive }” (Missing 'unsafe-eval')
csp-wasm-eval-violation = The page’s settings blocked WebAssembly ({ $effectiveDirective }) from being executed because it violates the following directive: “{ $directive }” (Missing 'wasm-unsafe-eval' or 'unsafe-eval')
csp-report-only-wasm-eval-violation = (Report-Only policy) The page’s settings would block WebAssembly ({ $effectiveDirective }) from being executed because it violates the following directive: “{ $directive }” (Missing 'wasm-unsafe-eval' or 'unsafe-eval')

## Variables:
##   $directive (String) - The directive that has been violated, including its value (e.g. “trusted-types myPolicy”).

csp-trusted-types-policy-violation = The page’s settings blocked creating a Trusted Types policy because it violates the following directive: “{ $directive }“
csp-report-only-trusted-types-policy-violation = (Report-Only policy) The page’s settings would block creating a Trusted Types policy because it violates the following directive: “{ $directive }“

##

csp-trusted-types-sink-violation = The page’s settings blocked assigning to an injection sink because it violates the following directive: “require-trusted-types-for ’script’“
csp-report-only-trusted-types-sink-violation = (Report-Only policy) The page’s settings would block assigning to an injection sink because it violates the following directive: “require-trusted-types-for ’script’“

## Variables:
##   $directive (String) - The directive that has been violated, including its value (e.g. “img-src 'self'”).
##   $source (String) - URL of the blocked resource.
##   $effectiveDirective (String) - Name of the directive that applies to the blocked resource (e.g. “img-src”).

csp-style-violation = The page’s settings blocked a style ({ $effectiveDirective }) at { $source } from being applied because it violates the following directive: “{ $directive }”
csp-report-only-style-violation = (Report-Only policy) The page’s settings would block a style ({ $effectiveDirective }) at { $source } from being applied because it violates the following directive: “{ $directive }”
csp-script-violation = The page’s settings blocked a script ({ $effectiveDirective }) at { $source } from being executed because it violates the following directive: “{ $directive }”
csp-report-only-script-violation = (Report-Only policy) The page’s settings would block a script ({ $effectiveDirective }) at { $source } from being executed because it violates the following directive: “{ $directive }”
csp-worker-violation = The page’s settings blocked a worker script ({ $effectiveDirective }) at { $source } from being executed because it violates the following directive: “{ $directive }”
csp-report-only-worker-violation = (Report-Only policy) The page’s settings would block a worker script ({ $effectiveDirective }) at { $source } from being executed because it violates the following directive: “{ $directive }”
csp-generic-violation = The page’s settings blocked the loading of a resource ({ $effectiveDirective }) at { $source } because it violates the following directive: “{ $directive }”
csp-report-only-generic-violation = (Report-Only policy) The page’s settings would block the loading of a resource ({ $effectiveDirective }) at { $source } because it violates the following directive: “{ $directive }”

## Violation reports.

# Variables:
#   $uri (String) - URI the report was sent to.
csp-report-invalid-uri = Tried to send report to invalid URI: “{ $uri }”
csp-too-many-reports = Prevented too many CSP reports from being sent within a short period of time.
# Variables:
#   $uri (String) - The report URI that couldn’t be parsed.
csp-report-uri-parse-error = couldn’t parse report URI: { $uri }
# Variables:
#   $uri (String) - The report URI that isn’t HTTP or HTTPS.
csp-report-uri-not-http = The report URI ({ $uri }) should be an HTTP or HTTPS URI.
# Variables:
#   $origin (String) - Origin of the page with the policy.
csp-report-only-without-reporting = This site ({ $origin }) has a Report-Only policy without a report-uri directive nor a report-to directive. CSP will not block and cannot report violations of this policy.
# Variables:
#   $group (String) - Name of the report group.
#   $character (String) - The invalid character (e.g. “/” or “$”).
csp-ignoring-invalid-report-group = Ignoring report-to directive group ‘{ $group }’ with invalid token ‘{ $character }’.

## Requests upgraded or blocked by a policy.

# Variables:
#   $url (String) - URL of the upgraded request.
#   $scheme (String) - The upgraded scheme (e.g. “https”).
csp-upgrade-insecure-request = Upgrading insecure request ‘{ $url }’ to use ‘{ $scheme }’
# Variables:
#   $url (String) - URL of the blocked request.
csp-block-all-mixed-content = Blocking insecure request ‘{ $url }’.

## Directives ignored or invalid in a policy.
##
## Variables:
##   $directive (String) - Name of the directive (e.g. “script-src”).

csp-unknown-directive = Couldn’t process unknown directive ‘{ $directive }’
csp-unsupported-directive = Not supporting directive ‘{ $directive }’. Directive and values will be ignored.
csp-duplicate-directive = Duplicate { $directive } directives detected.  All but the first instance will be ignored.
csp-ignoring-directive-without-values = Ignoring ‘{ $directive }’ since it does not contain any parameters.
csp-ignoring-sources-for-directive = Ignoring srcs for directive ‘{ $directive }’
# $directive is a directive not supported in a <meta> element, even if the text says “source”.
csp-ignoring-directive-from-meta = Ignoring source ‘{ $directive }’ (Not supported when delivered via meta element).
csp-ignoring-unsafe-eval = Ignoring ‘unsafe-eval’ or ‘wasm-unsafe-eval’ inside “{ $directive }”.
csp-strict-dynamic-without-hash-or-nonce = Keyword ‘strict-dynamic’ within “{ $directive }” with no valid nonce or hash might block all scripts from loading
csp-obsolete-block-all-mixed-content = Ignoring ‘{ $directive }’ because mixed content display upgrading makes block-all-mixed-content obsolete.
# Variables:
#   $token (String) - The token containing invalid characters.
csp-ignoring-invalid-token = Ignoring directive ‘{ $directive }’ because the token contains invalid characters ‘{ $token }’
# Variables:
#   $ignored (String) - Name of the ignored header (e.g. “x-frame-options”).
csp-ignored-because-of-directive = Ignoring ‘{ $ignored }’ because of ‘{ $directive }’ directive.

## Sources ignored or invalid in a policy.
##
## Variables:
##   $source (String) - The source as written in the policy (e.g. “'unsafe-inline'” or “https://example.com:80”).
##   $directive (String) - Name of the directive containing the source (e.g. “script-src-elem”).

csp-ignoring-duplicate-source = Ignoring duplicate source { $source }
csp-ignoring-source-with-nonce-or-hash = Ignoring “{ $source }” within { $directive }: nonce-source or hash-source specified
csp-ignoring-source-with-strict-dynamic = Ignoring “{ $source }” within { $directive }: ‘strict-dynamic’ specified
csp-ignoring-strict-dynamic = Ignoring source “{ $source }” (Only supported within script-src).
csp-unrecognized-source = Failed to parse unrecognized source { $source }
csp-invalid-source = Couldn’t parse invalid source { $source }
csp-invalid-port = Couldn’t parse port in { $source }

## Other invalid values in a policy.

# Variables:
#   $host (String) - The invalid host.
csp-invalid-host = Couldn’t parse invalid host { $host }
# Variables:
#   $hostname (String) - The hostname in the policy (e.g. “SELF”).
#   $keyword (String) - The keyword it resembles (e.g. “self”).
csp-hostname-might-be-keyword = Interpreting { $hostname } as a hostname, not a keyword. If you intended this to be a keyword, use ‘{ $keyword }’ (wrapped in single quotes).
# Variables:
#   $option (String) - The option that couldn’t be understood.
csp-ignoring-unknown-option = Ignoring unknown option { $option }
# Variables:
#   $flag (String) - The sandbox flag that couldn’t be understood.
csp-invalid-sandbox-flag = Couldn’t parse invalid sandbox flag ‘{ $flag }’
# Variables:
#   $count (String) - The number of values received.
csp-invalid-require-trusted-types-for-count = Received an invalid number of tokens for the ‘require-trusted-types-for‘ directive: { $count }; expected 1
# Variables:
#   $token (String) - The value received.
csp-invalid-require-trusted-types-for-value = Received an invalid token for the ‘require-trusted-types-for‘ directive: { $token }; expected ‘script‘
# Variables:
#   $token (String) - The value received.
csp-invalid-trusted-types-expression = Received an invalid token for the ‘trusted-types‘ directive: { $token }
# Variables:
#   $policy (String) - The full policy.
csp-ignoring-sandbox-in-report-only = Ignoring sandbox directive when delivered in a report-only policy ‘{ $policy }’
# Don't translate “<meta>”.
# Variables:
#   $policy (String) - The ignored policy.
csp-report-only-meta-ignored = The report-only Content Security Policy “{ $policy }” was delivered via a <meta> element, which is disallowed. The policy has been ignored.
