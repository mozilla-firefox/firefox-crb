/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { AIStorage } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/ai/AIStorage.sys.mjs"
);
const { NetUtil } = ChromeUtils.importESModule(
  "resource://gre/modules/NetUtil.sys.mjs"
);
const { Reflect } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/reflect/reflect.sys.mjs"
);

const HOST = "cookie-recipes";
const ORIGIN = `ai://${HOST}`;
const RESOLVER_CONTRACT_ID = "@mozilla.org/network/ai-chrome-resolver;1";

add_setup(() => {
  do_get_profile();
  Services.prefs.setBoolPref("network.ai-scheme.enabled", true);
  registerCleanupFunction(() =>
    Services.prefs.clearUserPref("network.ai-scheme.enabled")
  );
});

describe("ai: /_chrome/ URLs", () => {
  it("serves a Block module with its chrome: imports rewritten", async () => {
    const { contentType, text } = await load(
      `${ORIGIN}/_chrome/browser/content/aiwindow/components/aitab-page.mjs`
    );

    Assert.equal(contentType, "application/x-javascript");
    Assert.stringContains(
      text,
      `"/_chrome/browser/content/aiwindow/components/aitab-header.mjs"`
    );
    Assert.stringContains(text, `"/_chrome/global/content/vendor/lit.all.mjs"`);
    Assert.ok(!text.includes("chrome://"), "No chrome: URL is left");
  });

  it("rewrites a chrome: URL that a template completes", async () => {
    const { text } = await load(
      `${ORIGIN}/_chrome/global/content/elements/moz-button.mjs`
    );

    Assert.stringContains(text, "/_chrome/global/skin/icons/arrow-down${");
  });

  it("serves a file the allowlist lists individually", async () => {
    const { status } = await load(
      `${ORIGIN}/_chrome/global/content/vendor/lit.all.mjs`
    );

    Assert.equal(status, Cr.NS_OK);
  });

  it("answers not found for a file outside the allowlist", async () => {
    const { status } = await load(
      `${ORIGIN}/_chrome/global/content/customElements.js`
    );

    Assert.equal(status, Cr.NS_ERROR_FILE_NOT_FOUND);
  });

  it("answers not found for a missing file in an allowed directory", async () => {
    const { status } = await load(
      `${ORIGIN}/_chrome/global/skin/does-not-exist.css`
    );

    Assert.equal(status, Cr.NS_ERROR_FILE_NOT_FOUND);
  });

  it("answers not found for a path no chrome file can have", async () => {
    const { status } = await load(`${ORIGIN}/_chrome/global/skin/a:b.css`);

    Assert.equal(status, Cr.NS_ERROR_FILE_NOT_FOUND);
  });

  describe("with content stored at a /_chrome/ URL", () => {
    const path = "/_chrome/global/content/vendor/lit.all.mjs";

    beforeEach(() => AIStorage.put(HOST, path, "stored", "text/javascript"));
    afterEach(() => AIStorage.clear(HOST));

    it("serves the packaged file instead", async () => {
      const { text } = await load(ORIGIN + path);

      Assert.notEqual(text, "stored");
      Assert.stringContains(text, "LitElement");
    });
  });

  describe("by the type of load", () => {
    const spec = `${ORIGIN}/_chrome/browser/content/aiwindow/assets/smart-page-16.svg`;

    for (const [name, type] of [
      ["script", Ci.nsIContentPolicy.TYPE_INTERNAL_SCRIPT],
      ["module", Ci.nsIContentPolicy.TYPE_INTERNAL_MODULE],
      ["stylesheet", Ci.nsIContentPolicy.TYPE_INTERNAL_STYLESHEET],
      ["CSS module", Ci.nsIContentPolicy.TYPE_STYLESHEET],
      ["image", Ci.nsIContentPolicy.TYPE_INTERNAL_IMAGE],
      ["srcset image", Ci.nsIContentPolicy.TYPE_IMAGESET],
      ["fetch", Ci.nsIContentPolicy.TYPE_FETCH],
      ["SVG reference", Ci.nsIContentPolicy.TYPE_INTERNAL_EXTERNAL_RESOURCE],
    ]) {
      it(`serves the file for a ${name} load`, async () => {
        const { status } = await load(spec, type);

        Assert.equal(status, Cr.NS_OK);
      });
    }

    for (const [name, type] of [
      ["page", Ci.nsIContentPolicy.TYPE_DOCUMENT],
      ["frame", Ci.nsIContentPolicy.TYPE_SUBDOCUMENT],
      ["object", Ci.nsIContentPolicy.TYPE_OBJECT],
      ["XHR", Ci.nsIContentPolicy.TYPE_XMLHTTPREQUEST],
      ["XSLT", Ci.nsIContentPolicy.TYPE_XSLT],
      ["font", Ci.nsIContentPolicy.TYPE_FONT],
      ["worker", Ci.nsIContentPolicy.TYPE_INTERNAL_WORKER],
      [
        "worker importScripts",
        Ci.nsIContentPolicy.TYPE_INTERNAL_WORKER_IMPORT_SCRIPTS,
      ],
      [
        "speculation rules",
        Ci.nsIContentPolicy.TYPE_INTERNAL_SPECULATION_RULES,
      ],
      ["generic", Ci.nsIContentPolicy.TYPE_OTHER],
    ]) {
      it(`refuses the file for a ${name} load`, async () => {
        const { status } = await load(spec, type);

        Assert.equal(status, Cr.NS_ERROR_DOM_BAD_URI);
      });
    }

    it("serves the file for a generic load from DevTools", async () => {
      const { status } = await load(spec, Ci.nsIContentPolicy.TYPE_OTHER, true);

      Assert.equal(status, Cr.NS_OK);
    });
  });
});

describe("the files an ai: page imports", () => {
  it("only load files from the page's own origin", async () => {
    const chromePath = `${ORIGIN}/_chrome/`;
    const urls = new Set([
      `${chromePath}browser/content/aiwindow/components/aitab.mjs`,
    ]);
    const loadsFromElsewhere = [];

    // The loop also visits the URLs added during it.
    for (const url of urls) {
      const { status, contentType, text } = await load(url);
      Assert.equal(status, Cr.NS_OK, `${url} is served`);
      if (text.includes("chrome://")) {
        loadsFromElsewhere.push(`a chrome: URL in ${url}`);
      }
      if (contentType != "application/x-javascript") {
        continue;
      }
      const { imports, templateUrls } = findUrls(text, url);
      for (const found of [...imports, ...templateUrls]) {
        if (!found.startsWith(chromePath)) {
          loadsFromElsewhere.push(`${found} in ${url}`);
        }
      }
      for (const imported of imports) {
        if (imported.startsWith(chromePath)) {
          urls.add(imported);
        }
      }
    }

    Assert.greater(urls.size, 1, "The page's imports are followed");
    Assert.deepEqual(
      loadsFromElsewhere,
      [],
      "Every URL is served from /_chrome/"
    );
  });
});

describe("the chrome resolver service", () => {
  it("refuses a .. segment that leaves an allowed directory", async () => {
    const response = await resolver().resolve(
      "global/skin/../content/customElements.js"
    );

    Assert.equal(response, null);
  });

  it("refuses a %2e%2e segment that would decode to ..", async () => {
    const response = await resolver().resolve(
      "global/skin/%2e%2e/content/customElements.js"
    );

    Assert.equal(response, null);
  });

  it("refuses a directory in an allowed directory", async () => {
    const response = await resolver().resolve("global/skin/icons/");

    Assert.equal(response, null);
  });

  it("refuses a directory named without its trailing slash", async () => {
    const response = await resolver().resolve("global/skin/icons");

    Assert.equal(response, null);
  });

  it("refuses a file type that allowed directories don't serve", async () => {
    const response = await resolver().resolve("branding/content/document.ico");

    Assert.equal(response, null);
  });

  for (const suffix of ["?.svg", "#.svg"]) {
    it(`refuses a file type hidden by ${suffix}`, async () => {
      const response = await resolver().resolve(
        `branding/content/document.ico${suffix}`
      );

      Assert.equal(response, null);
    });
  }

  it("refuses a directory named like an AITab component", async () => {
    const path = "browser/content/aiwindow/components/aitab-assets/";
    const profile = await IOUtils.getDirectory(PathUtils.profileDir);
    const manifest = await IOUtils.getFile(PathUtils.profileDir, "manifest");
    const chromeOverride = Cc["@mozilla.org/addons/addon-manager-startup;1"]
      .getService(Ci.amIAddonManagerStartup)
      .registerChrome(Services.io.newFileURI(manifest), [
        ["override", `chrome://${path}`, Services.io.newFileURI(profile).spec],
      ]);

    const response = await resolver().resolve(path);
    chromeOverride.destruct();

    Assert.equal(response, null);
  });

  it("serves an empty file", async () => {
    const emptyFile = await IOUtils.getFile(PathUtils.profileDir, "empty.css");
    await IOUtils.writeUTF8(emptyFile.path, "");
    const manifest = await IOUtils.getFile(PathUtils.profileDir, "manifest");
    const chromeOverride = Cc["@mozilla.org/addons/addon-manager-startup;1"]
      .getService(Ci.amIAddonManagerStartup)
      .registerChrome(Services.io.newFileURI(manifest), [
        [
          "override",
          "chrome://global/skin/empty.css",
          Services.io.newFileURI(emptyFile).spec,
        ],
      ]);

    const response = await resolver().resolve("global/skin/empty.css");
    chromeOverride.destruct();

    Assert.equal(await response.text(), "");
  });
});

/**
 * Loads `spec` through the ai: protocol handler in the parent process.
 *
 * @param {string} spec - An ai: URL.
 * @param {nsContentPolicyType} [contentPolicyType] - What the load is for.
 * @param {boolean} [isInDevToolsContext] - Whether DevTools makes the load.
 * @returns {Promise<{status: nsresult, contentType: string, text: ?string}>}
 *   The load's status, and when it succeeded its content type and body
 *   decoded as UTF-8.
 */
function load(
  spec,
  contentPolicyType = Ci.nsIContentPolicy.TYPE_FETCH,
  isInDevToolsContext = false
) {
  const channel = NetUtil.newChannel({
    uri: spec,
    loadUsingSystemPrincipal: true,
    contentPolicyType,
  });
  channel.loadInfo.isInDevToolsContext = isInDevToolsContext;
  return new Promise(resolve => {
    NetUtil.asyncFetch(channel, (stream, status) => {
      const succeeded = Components.isSuccessCode(status);
      resolve({
        status,
        contentType: succeeded ? channel.contentType : "",
        text: succeeded
          ? NetUtil.readInputStreamToString(stream, stream.available(), {
              charset: "UTF-8",
            })
          : null,
      });
    });
  });
}

/**
 * Finds the URLs a module imports, and those its HTML templates load through
 * src and href attributes. Links are left out, since they load nothing, and so
 * are values that start with an expression, since only the page knows them.
 *
 * @param {string} source - The module's source.
 * @param {string} moduleUrl - The module's URL, which its imports resolve against.
 *   Templates resolve against the page's URL.
 * @returns {{imports: string[], templateUrls: string[]}} Absolute URLs.
 */
function findUrls(source, moduleUrl) {
  // Stands in for the expressions in a template.
  const EXPRESSION = "__AITAB_TEMPLATE_EXPRESSION__";
  const imports = [];
  const templateUrls = [];
  const visit = node => {
    if (node?.moduleRequest) {
      imports.push(new URL(node.moduleRequest.source.value, moduleUrl).href);
    }
    if (node?.type == "TaggedTemplate") {
      const markup = node.arguments[0].cooked.join(EXPRESSION);
      const template = new DOMParser().parseFromString(markup, "text/html");
      for (const element of template.querySelectorAll("[src], :not(a)[href]")) {
        const value =
          element.getAttribute("src") ?? element.getAttribute("href");
        if (!value.startsWith(EXPRESSION)) {
          templateUrls.push(new URL(value, `${ORIGIN}/`).href);
        }
      }
    }
    if (node && typeof node == "object") {
      Object.values(node).forEach(visit);
    }
  };
  visit(Reflect.parse(source, { target: "module", loc: false }));
  return { imports, templateUrls };
}

/**
 * Gets the resolver by its contract ID, as the ai: handler does, so the tests
 * also cover its registration.
 *
 * @returns {nsIAIChromeResolver} The registered resolver service.
 */
function resolver() {
  return Cc[RESOLVER_CONTRACT_ID].getService(Ci.nsIAIChromeResolver);
}
