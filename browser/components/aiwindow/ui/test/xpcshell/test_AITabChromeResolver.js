/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { AITabChromeResolver } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/AITabChromeResolver.sys.mjs"
);

add_setup(() => {
  do_get_profile();
});

describe("AITabChromeResolver.resolve", () => {
  describe("an allowed path", () => {
    it("serves a Block module with its chrome: imports rewritten", async () => {
      const text = await resolveText(
        "browser/content/aiwindow/components/aitab-page.mjs"
      );

      Assert.stringContains(
        text,
        `"/_chrome/browser/content/aiwindow/components/aitab-header.mjs"`
      );
      Assert.stringContains(
        text,
        `"/_chrome/global/content/vendor/lit.all.mjs"`
      );
      Assert.ok(!text.includes("chrome://"), "No chrome: URL is left");
    });

    it("rewrites a chrome: URL that a template completes", async () => {
      const text = await resolveText("global/content/elements/moz-button.mjs");

      Assert.stringContains(text, "/_chrome/global/skin/icons/arrow-down${");
    });

    it("serves an allowlisted file from a directory that is not served", async () => {
      const file = await AITabChromeResolver.resolve(
        "global/content/vendor/lit.all.mjs"
      );

      Assert.ok(file);
    });

    it("serves an empty file", async () => {
      const emptyFile = await IOUtils.getFile(
        PathUtils.profileDir,
        "empty.css"
      );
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

      const file = await AITabChromeResolver.resolve("global/skin/empty.css");
      chromeOverride.destruct();

      Assert.equal(await file.text(), "");
    });
  });

  describe("a refused path", () => {
    it("refuses a file outside the allowlist", async () => {
      const file = await AITabChromeResolver.resolve(
        "global/content/customElements.js"
      );

      Assert.equal(file, null);
    });

    it("refuses a missing file in an allowed directory", async () => {
      const file = await AITabChromeResolver.resolve(
        "global/skin/does-not-exist.css"
      );

      Assert.equal(file, null);
    });

    it("refuses a .. segment that leaves an allowed directory", async () => {
      const file = await AITabChromeResolver.resolve(
        "global/skin/../content/customElements.js"
      );

      Assert.equal(file, null);
    });

    it("refuses a %2e%2e segment that would decode to ..", async () => {
      const file = await AITabChromeResolver.resolve(
        "global/skin/%2e%2e/content/customElements.js"
      );

      Assert.equal(file, null);
    });

    it("refuses a directory in an allowed directory", async () => {
      const listing = await AITabChromeResolver.resolve("global/skin/icons/");

      Assert.equal(listing, null);
    });

    it("refuses a directory named without its trailing slash", async () => {
      const listing = await AITabChromeResolver.resolve("global/skin/icons");

      Assert.equal(listing, null);
    });

    it("refuses a file type that allowed directories don't serve", async () => {
      const file = await AITabChromeResolver.resolve(
        "branding/content/document.ico"
      );

      Assert.equal(file, null);
    });

    for (const suffix of ["?.svg", "#.svg"]) {
      it(`refuses a file type hidden by ${suffix}`, async () => {
        const file = await AITabChromeResolver.resolve(
          `branding/content/document.ico${suffix}`
        );

        Assert.equal(file, null);
      });
    }

    it("refuses a directory named like an AITab component", async () => {
      const path = "browser/content/aiwindow/components/aitab-assets/";
      const profile = await IOUtils.getDirectory(PathUtils.profileDir);
      const manifest = await IOUtils.getFile(PathUtils.profileDir, "manifest");
      const chromeOverride = Cc["@mozilla.org/addons/addon-manager-startup;1"]
        .getService(Ci.amIAddonManagerStartup)
        .registerChrome(Services.io.newFileURI(manifest), [
          [
            "override",
            `chrome://${path}`,
            Services.io.newFileURI(profile).spec,
          ],
        ]);

      const file = await AITabChromeResolver.resolve(path);
      chromeOverride.destruct();

      Assert.equal(file, null);
    });

    it("refuses a path no chrome file can have", async () => {
      const file = await AITabChromeResolver.resolve("global/skin/a:b.css");

      Assert.equal(file, null);
    });
  });
});

/**
 * Fails the calling test with a TypeError if `path` is not served.
 *
 * @param {string} path - The path to resolve, after /_chrome/.
 * @returns {Promise<string>} The served body decoded as UTF-8.
 */
async function resolveText(path) {
  const response = await AITabChromeResolver.resolve(path);
  return response.text();
}
