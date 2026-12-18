"use strict";

add_task(async function test_sandbox_pages() {
  const TESTS = [
    {
      pages: [],
      isSandboxed: {
        page01: false,
        page02: false,
      },
    },
    {
      pages: ["page01.html"],
      isSandboxed: {
        page01: true,
        page02: false,
      },
    },
    {
      pages: ["/page01.html"],
      isSandboxed: {
        page01: true,
        page02: false,
      },
    },
    {
      pages: ["/page01.html", "/page02.html"],
      isSandboxed: {
        page01: true,
        page02: true,
      },
    },
    {
      pages: ["/page*.html"],
      isSandboxed: {
        page01: true,
        page02: true,
      },
    },
    {
      pages: ["*"],
      isSandboxed: {
        page01: true,
        page02: true,
      },
    },
    {
      pages: ["/page??.html"],
      isSandboxed: {
        page01: false,
        page02: false,
      },
    },
  ];

  const contentPage = await ExtensionTestUtils.loadContentPage("about:blank");
  for (const test of TESTS) {
    for (const manifest_version of [2, 3]) {
      info(
        `Testing sandbox pages: ${test.pages.join(", ")} for manifest version ${manifest_version}`
      );
      const extension = ExtensionTestUtils.loadExtension({
        manifest: { manifest_version, sandbox: { pages: test.pages } },
        files: {
          "page01.html": `<!DOCTYPE html><title>01</title>`,
          "page02.html": `<!DOCTYPE html><title>02</title>`,
        },
      });
      await extension.startup();

      await contentPage.loadURL(extension.extension.getURL("page01.html"));
      const page01IsSandboxed = await contentPage.spawn(
        [],
        () => content.window.wrappedJSObject.origin === "null"
      );
      equal(
        page01IsSandboxed,
        test.isSandboxed.page01,
        "page01.html is sandboxed"
      );

      await contentPage.loadURL(
        extension.extension.getURL("page02.html?test=param#testHash")
      );
      const page02IsSandboxed = await contentPage.spawn(
        [],
        () => content.window.wrappedJSObject.origin === "null"
      );
      equal(
        page02IsSandboxed,
        test.isSandboxed.page02,
        "page02.html is sandboxed"
      );

      await extension.unload();
    }
  }
  await contentPage.close();
});
