# Any copyright is dedicated to the Public Domain.
# http://creativecommons.org/publicdomain/zero/1.0/

import fluent.syntax.ast as FTL
from fluent.migrate.helpers import VARIABLE_REFERENCE
from fluent.migrate.transforms import COPY, REPLACE


def migrate(ctx):
    """Bug 2106011 - Migrate security.properties to Fluent, part {index}."""

    source = "dom/chrome/security/security.properties"
    target = "dom/dom/security.ftl"
    ctx.add_transforms(
        target,
        target,
        [
            FTL.Message(
                id=FTL.Identifier("security-mixed-display-content-blocked"),
                value=REPLACE(
                    source,
                    "BlockMixedDisplayContent",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-mixed-active-content-blocked"),
                value=REPLACE(
                    source,
                    "BlockMixedActiveContent",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-mixed-active-content-loaded"),
                value=REPLACE(
                    source,
                    "LoadingMixedActiveContent2",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-mixed-display-content-loaded"),
                value=REPLACE(
                    source,
                    "LoadingMixedDisplayContent2",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-mixed-content-download-blocked"),
                value=REPLACE(
                    source,
                    "MixedContentBlockedDownload",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-mixed-content-auto-upgrade"),
                value=REPLACE(
                    source,
                    "MixedContentAutoUpgrade",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("scheme"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-cors-disabled"),
                value=REPLACE(
                    source,
                    "CORSDisabled",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-cors-did-not-succeed"),
                value=REPLACE(
                    source,
                    "CORSDidNotSucceed2",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("status"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-cors-origin-header-not-added"),
                value=REPLACE(
                    source,
                    "CORSOriginHeaderNotAdded",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-cors-external-redirect-not-allowed"),
                value=REPLACE(
                    source,
                    "CORSExternalRedirectNotAllowed",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-cors-request-not-http"),
                value=REPLACE(
                    source,
                    "CORSRequestNotHttp",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-cors-missing-allow-origin"),
                value=REPLACE(
                    source,
                    "CORSMissingAllowOrigin2",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("status"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-cors-multiple-allow-origin-not-allowed"),
                value=REPLACE(
                    source,
                    "CORSMultipleAllowOriginNotAllowed",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-cors-allow-origin-not-matching-origin"),
                value=REPLACE(
                    source,
                    "CORSAllowOriginNotMatchingOrigin",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("allowedOrigin"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-cors-not-supporting-credentials"),
                value=REPLACE(
                    source,
                    "CORSNotSupportingCredentials",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-cors-method-not-found"),
                value=REPLACE(
                    source,
                    "CORSMethodNotFound",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-cors-missing-allow-credentials"),
                value=REPLACE(
                    source,
                    "CORSMissingAllowCredentials",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-cors-preflight-did-not-succeed"),
                value=REPLACE(
                    source,
                    "CORSPreflightDidNotSucceed3",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("status"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-cors-invalid-allow-method"),
                value=REPLACE(
                    source,
                    "CORSInvalidAllowMethod",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("method"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-cors-invalid-allow-header"),
                value=REPLACE(
                    source,
                    "CORSInvalidAllowHeader",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("header"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-cors-missing-allow-header-from-preflight"),
                value=REPLACE(
                    source,
                    "CORSMissingAllowHeaderFromPreflight2",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("header"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier(
                    "security-cors-allow-header-from-preflight-deprecation"
                ),
                value=REPLACE(
                    source,
                    "CORSAllowHeaderFromPreflightDeprecation",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-hsts-unknown-error"),
                value=COPY(source, "STSUnknownError"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-hsts-could-not-parse-header"),
                value=COPY(source, "STSCouldNotParseHeader"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-hsts-no-max-age"),
                value=COPY(source, "STSNoMaxAge"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-hsts-multiple-max-ages"),
                value=COPY(source, "STSMultipleMaxAges"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-hsts-invalid-max-age"),
                value=COPY(source, "STSInvalidMaxAge"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-hsts-multiple-include-subdomains"),
                value=COPY(source, "STSMultipleIncludeSubdomains"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-hsts-invalid-include-subdomains"),
                value=COPY(source, "STSInvalidIncludeSubdomains"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-hsts-could-not-save-state"),
                value=COPY(source, "STSCouldNotSaveState"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-insecure-password-on-page"),
                value=COPY(source, "InsecurePasswordsPresentOnPage"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-insecure-password-form-action"),
                value=COPY(source, "InsecureFormActionPasswordsPresent"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-insecure-password-on-iframe"),
                value=COPY(source, "InsecurePasswordsPresentOnIframe"),
            ),
            FTL.Message(
                id=FTL.Identifier(
                    "security-iframe-sandbox-allow-scripts-and-same-origin"
                ),
                value=COPY(source, "BothAllowScriptsAndSameOriginPresent"),
            ),
            FTL.Message(
                id=FTL.Identifier(
                    "security-iframe-sandbox-allow-top-navigation-and-user-activation"
                ),
                value=COPY(source, "BothAllowTopNavigationAndUserActivationPresent"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-iframe-sandbox-download-blocked"),
                value=REPLACE(
                    source,
                    "IframeSandboxBlockedDownload",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-sandbox-custom-protocol-blocked"),
                value=REPLACE(
                    source,
                    "SandboxBlockedCustomProtocols",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-sri-malformed-hash"),
                value=REPLACE(
                    source,
                    "MalformedIntegrityHash",
                    {
                        "%1$S": VARIABLE_REFERENCE("token"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-sri-invalid-length"),
                value=COPY(source, "InvalidIntegrityLength"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-sri-invalid-base64"),
                value=COPY(source, "InvalidIntegrityBase64"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-sri-integrity-mismatch"),
                value=REPLACE(
                    source,
                    "IntegrityMismatch3",
                    {
                        "%1$S": VARIABLE_REFERENCE("algorithm"),
                        "%2$S": VARIABLE_REFERENCE("url"),
                        "%3$S": VARIABLE_REFERENCE("hash"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-sri-ineligible-resource"),
                value=REPLACE(
                    source,
                    "IneligibleResource",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-sri-unsupported-hash-algorithm"),
                value=REPLACE(
                    source,
                    "UnsupportedHashAlg",
                    {
                        "%1$S": VARIABLE_REFERENCE("algorithm"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-sri-no-valid-metadata"),
                value=COPY(source, "NoValidMetadata"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-weak-cipher-suite"),
                value=COPY(source, "WeakCipherSuiteWarning"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-deprecated-tls-version"),
                value=COPY(source, "DeprecatedTLSVersion2"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-mime-type-mismatch"),
                value=REPLACE(
                    source,
                    "MimeTypeMismatch2",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("mimeType"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-xcto-header-value-missing"),
                value=REPLACE(
                    source,
                    "XCTOHeaderValueMissing",
                    {
                        "%1$S": VARIABLE_REFERENCE("value"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-xcto-mime-type-missing"),
                value=REPLACE(
                    source,
                    "XTCOWithMIMEValueMissing",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-script-blocked-wrong-mime-type"),
                value=REPLACE(
                    source,
                    "BlockScriptWithWrongMimeType2",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("mimeType"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-script-loaded-wrong-mime-type"),
                value=REPLACE(
                    source,
                    "WarnScriptWithWrongMimeType",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("mimeType"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-import-scripts-blocked-wrong-mime-type"),
                value=REPLACE(
                    source,
                    "BlockImportScriptsWithWrongMimeType",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("mimeType"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-worker-blocked-wrong-mime-type"),
                value=REPLACE(
                    source,
                    "BlockWorkerWithWrongMimeType",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("mimeType"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-module-blocked-wrong-mime-type"),
                value=REPLACE(
                    source,
                    "BlockModuleWithWrongMimeType",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("mimeType"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-json-module-blocked-wrong-mime-type"),
                value=REPLACE(
                    source,
                    "BlockJsonModuleWithWrongMimeType",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("mimeType"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-file-script-blocked-wrong-mime-type"),
                value=REPLACE(
                    source,
                    "BlockFileScriptWithWrongMimeType",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("mimeType"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-extension-script-blocked-wrong-extension"),
                value=REPLACE(
                    source,
                    "BlockExtensionScriptWithWrongExt",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-top-level-data-uri-navigation-blocked"),
                value=REPLACE(
                    source,
                    "BlockTopLevelDataURINavigation",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-redirect-to-data-uri-blocked"),
                value=REPLACE(
                    source,
                    "BlockRedirectToDataURI",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-browser-eval-restricted"),
                value=REPLACE(
                    source,
                    "RestrictBrowserEvalUsage",
                    {
                        "%1$S": VARIABLE_REFERENCE("location"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-clear-site-data-running"),
                value=REPLACE(
                    source,
                    "RunningClearSiteDataValue",
                    {
                        "%1$S": VARIABLE_REFERENCE("type"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-clear-site-data-unknown-value"),
                value=REPLACE(
                    source,
                    "UnknownClearSiteDataValue",
                    {
                        "%1$S": VARIABLE_REFERENCE("value"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-reporting-header-invalid-json"),
                value=COPY(source, "ReportingHeaderInvalidJSON"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-reporting-header-invalid-group-name"),
                value=COPY(source, "ReportingHeaderInvalidNameItem"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-reporting-header-duplicate-group"),
                value=REPLACE(
                    source,
                    "ReportingHeaderDuplicateGroup",
                    {
                        "%1$S": VARIABLE_REFERENCE("group"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-reporting-header-invalid-item"),
                value=REPLACE(
                    source,
                    "ReportingHeaderInvalidItem",
                    {
                        "%1$S": VARIABLE_REFERENCE("item"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-reporting-header-invalid-endpoint"),
                value=REPLACE(
                    source,
                    "ReportingHeaderInvalidEndpoint",
                    {
                        "%1$S": VARIABLE_REFERENCE("item"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-reporting-header-invalid-endpoint-url"),
                value=REPLACE(
                    source,
                    "ReportingHeaderInvalidURLEndpoint",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("item"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-permissions-policy-unsupported-feature"),
                value=REPLACE(
                    source,
                    "PermissionsPolicyUnsupportedFeatureName",
                    {
                        "%1$S": VARIABLE_REFERENCE("feature"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-permissions-policy-empty-allow-list"),
                value=REPLACE(
                    source,
                    "PermissionsPolicyInvalidEmptyAllowValue",
                    {
                        "%1$S": VARIABLE_REFERENCE("feature"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier(
                    "security-permissions-policy-unsupported-allow-value"
                ),
                value=REPLACE(
                    source,
                    "PermissionsPolicyInvalidAllowValue",
                    {
                        "%1$S": VARIABLE_REFERENCE("value"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-referrer-length-over-limit"),
                value=REPLACE(
                    source,
                    "ReferrerLengthOverLimitation",
                    {
                        "%1$S": VARIABLE_REFERENCE("limit"),
                        "%2$S": VARIABLE_REFERENCE("origin"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-referrer-origin-length-over-limit"),
                value=REPLACE(
                    source,
                    "ReferrerOriginLengthOverLimitation",
                    {
                        "%1$S": VARIABLE_REFERENCE("limit"),
                        "%2$S": VARIABLE_REFERENCE("origin"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-referrer-policy-relaxing-warning"),
                value=REPLACE(
                    source,
                    "ReferrerPolicyDisallowRelaxingWarning",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-referrer-policy-relaxing-ignored"),
                value=REPLACE(
                    source,
                    "ReferrerPolicyDisallowRelaxingMessage",
                    {
                        "%1$S": VARIABLE_REFERENCE("policy"),
                        "%2$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-x-frame-options-invalid"),
                value=REPLACE(
                    source,
                    "XFrameOptionsInvalid",
                    {
                        "%1$S": VARIABLE_REFERENCE("value"),
                        "%2$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-x-frame-options-deny"),
                value=REPLACE(
                    source,
                    "XFrameOptionsDeny",
                    {
                        "%1$S": VARIABLE_REFERENCE("value"),
                        "%2$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-https-only-upgrade-request"),
                value=REPLACE(
                    source,
                    "HTTPSOnlyUpgradeRequest",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("scheme"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-https-only-exempt-request"),
                value=REPLACE(
                    source,
                    "HTTPSOnlyNoUpgradeException",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-https-only-failed-request"),
                value=REPLACE(
                    source,
                    "HTTPSOnlyFailedRequest",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("error"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-https-only-failed-downgrade-again"),
                value=REPLACE(
                    source,
                    "HTTPSOnlyFailedDowngradeAgain",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-https-only-upgrade-speculative-connection"),
                value=REPLACE(
                    source,
                    "HTTPSOnlyUpgradeSpeculativeConnection",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("scheme"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-secure-upgrade-request"),
                value=REPLACE(
                    source,
                    "SecureUpgradeRequest",
                    {
                        "%1$S": VARIABLE_REFERENCE("mechanism"),
                        "%2$S": VARIABLE_REFERENCE("url"),
                        "%3$S": VARIABLE_REFERENCE("scheme"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-https-first-schemeless"),
                value=COPY(source, "HTTPSFirstSchemeless"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-https-first-adding-exception"),
                value=REPLACE(
                    source,
                    "HTTPSFirstAddingException",
                    {
                        "%1$S": VARIABLE_REFERENCE("host"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-sanitizer-allow-element-ignored"),
                value=COPY(source, "SanitizerAllowElementIgnored2"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-integrity-policy-script-blocked"),
                value=REPLACE(
                    source,
                    "IntegrityPolicyEnforceBlockedScript",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier(
                    "security-integrity-policy-report-only-script-blocked"
                ),
                value=REPLACE(
                    source,
                    "IntegrityPolicyReportOnlyBlockedScript",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-integrity-policy-stylesheet-blocked"),
                value=REPLACE(
                    source,
                    "IntegrityPolicyEnforceBlockedStylesheet",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier(
                    "security-integrity-policy-report-only-stylesheet-blocked"
                ),
                value=REPLACE(
                    source,
                    "IntegrityPolicyReportOnlyBlockedStylesheet",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-waict-hash-mismatch"),
                value=REPLACE(
                    source,
                    "WAICTHashMismatch",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("expected"),
                        "%3$S": VARIABLE_REFERENCE("computed"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-waict-resource-not-in-manifest"),
                value=REPLACE(
                    source,
                    "WAICTResourceNotInManifest",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("hash"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-waict-header-parse-error"),
                value=REPLACE(
                    source,
                    "WAICTHeaderParseError",
                    {
                        "%1$S": VARIABLE_REFERENCE("header"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-waict-header-field-parse-error"),
                value=REPLACE(
                    source,
                    "WAICTHeaderFieldParseError",
                    {
                        "%1$S": VARIABLE_REFERENCE("header"),
                        "%2$S": VARIABLE_REFERENCE("field"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-waict-header-manifest-parse-error"),
                value=REPLACE(
                    source,
                    "WAICTHeaderManifestParseError",
                    {
                        "%1$S": VARIABLE_REFERENCE("header"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-waict-manifest-fetch-url-parse-error"),
                value=REPLACE(
                    source,
                    "WAICTManifestFetchURLParseError",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-waict-manifest-fetch-error"),
                value=REPLACE(
                    source,
                    "WAICTManifestFetchError",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-waict-manifest-json-parse-error"),
                value=COPY(source, "WAICTManifestJSONParseError"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-waict-manifest-invalid-hash"),
                value=REPLACE(
                    source,
                    "WAICTManifestInvalidHash",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("hash"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-waict-manifest-invalid-url"),
                value=REPLACE(
                    source,
                    "WAICTManifestInvalidURL",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-waict-manifest-invalid-any-hash"),
                value=REPLACE(
                    source,
                    "WAICTManifestInvalidAnyHash",
                    {
                        "%1$S": VARIABLE_REFERENCE("hash"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-connection-allowlist-blocked"),
                value=REPLACE(
                    source,
                    "ConnectionAllowlistBlocked",
                    {
                        "%1$S": VARIABLE_REFERENCE("resource"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-connection-allowlist-report-only-blocked"),
                value=REPLACE(
                    source,
                    "ConnectionAllowlistReportOnlyBlocked",
                    {
                        "%1$S": VARIABLE_REFERENCE("resource"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("security-connection-allowlist-redirect-blocked"),
                value=REPLACE(
                    source,
                    "ConnectionAllowlistRedirectBlocked",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier(
                    "security-connection-allowlist-report-only-redirect-blocked"
                ),
                value=REPLACE(
                    source,
                    "ConnectionAllowlistReportOnlyRedirectBlocked",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                    },
                ),
            ),
        ],
    )
