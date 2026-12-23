/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const ssm = Services.scriptSecurityManager;

const CHROME_FILE = "chrome://global/content/vendor/lit.all.mjs";

function principalFor(spec) {
  return ssm.createContentPrincipal(Services.io.newURI(spec), {});
}

function canLoad(principal, spec, flags = ssm.ALLOW_CHROME) {
  try {
    ssm.checkLoadURIWithPrincipal(
      principal,
      Services.io.newURI(spec),
      flags | ssm.DONT_REPORT_ERRORS
    );
    return true;
  } catch {
    return false;
  }
}

add_task(function test_ai_documents_have_the_chrome_access_of_web_content() {
  const aiPrincipal = principalFor("ai://cookie-recipes");

  Assert.ok(
    !canLoad(aiPrincipal, CHROME_FILE),
    "ai: documents cannot load chrome: files that aren't content-accessible"
  );
  Assert.ok(
    !canLoad(aiPrincipal, "resource://gre/modules/NetUtil.sys.mjs"),
    "ai: documents cannot load resource: files"
  );
  Assert.ok(
    !canLoad(principalFor("https://example.com"), CHROME_FILE),
    "Web content cannot load chrome: files that aren't content-accessible"
  );
});
