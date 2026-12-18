/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { HttpServer } = ChromeUtils.importESModule(
  "resource://testing-common/httpd.sys.mjs"
);
const { PageThumbsStorage } = ChromeUtils.importESModule(
  "resource://gre/modules/PageThumbs.sys.mjs"
);

describe("AITab thumbnail recovery", () => {
  const heading = "An AITab with a missing thumbnail";
  const sourceWidth = 1920;
  let fixture;
  usePrefs([
    ["browser.smartwindow.aitab.enabled", true],
    ["browser.pagethumbnails.capturing_disabled", false],
  ]);

  beforeEach(async () => {
    fixture = null;
    const slug = `thumbnail-recovery-${crypto.randomUUID()}`;
    // Large enough for the highlights to show it at any common display scale.
    const canvas = new OffscreenCanvas(sourceWidth, 1080);
    canvas.getContext("2d").fillRect(0, 0, sourceWidth, 1080);
    const png = await canvas.convertToBlob({ type: "image/png" });
    const imageBytes = String.fromCharCode(
      ...new Uint8Array(await png.arrayBuffer())
    );
    // Hold the image response so we can check that the AITab renders while
    // the real thumbnail service is still waiting for the image.
    const server = new HttpServer();
    server.registerPathHandler("/thumbnail.png", (_request, response) => {
      response.processAsync();
      response.setHeader("Content-Type", "image/png");
      fixture.pendingResponse = response;
    });
    server.start(-1);
    const imageUrl = `http://localhost:${server.identity.primaryPort}/thumbnail.png`;
    fixture = { slug, server, imageUrl, imageBytes, pendingResponse: null };

    await AITabStore.create({
      slug,
      convId: slug,
      title: heading,
      components: { surface: makeHighlightsSurface(heading, imageUrl) },
      context: { urlsUsed: [{ url: "https://example.com/", imageUrl }] },
    });
  });

  afterEach(async () => {
    if (fixture) {
      fixture.pendingResponse?.finish();
      await Promise.all([
        new Promise(resolve => fixture.server.stop(resolve)),
        AITabStore.deleteBySlug(fixture.slug),
        PageThumbsStorage.remove(aitabThumbnailKey(fixture.imageUrl)),
      ]);
      fixture = null;
    }
  });

  it("renders a saved AITab while a missing thumbnail is recovered", async () => {
    await BrowserTestUtils.withNewTab(
      `about:smartpage?page=${fixture.slug}`,
      async browser => {
        await SpecialPowers.spawn(browser, [heading], async expectedHeading => {
          await content.customElements.whenDefined("aitab-page");
          const page =
            content.document.querySelector("aitab-page").wrappedJSObject;
          await ContentTaskUtils.waitForCondition(
            () => page.status === "ready",
            "The AITab renders while the image response is pending"
          );
          const header = page.shadowRoot.querySelector("aitab-header");
          await header.updateComplete;
          Assert.equal(
            header.shadowRoot.querySelector("h1").textContent.trim(),
            expectedHeading
          );

          const highlights = page.shadowRoot.querySelector("aitab-highlights");
          await highlights.updateComplete;
          Assert.equal(
            highlights.shadowRoot.querySelector("aitab-image"),
            null
          );
        });
        await TestUtils.waitForCondition(
          () => fixture.pendingResponse,
          "Firefox requests the source image on a cache miss"
        );

        fixture.pendingResponse.write(fixture.imageBytes);
        fixture.pendingResponse.finish();
        fixture.pendingResponse = null;

        await SpecialPowers.spawn(
          browser,
          // Captures never upscale past the source width.
          [Math.min(aitabCaptureWidth(), sourceWidth)],
          async width => {
            const page =
              content.document.querySelector("aitab-page").wrappedJSObject;
            await ContentTaskUtils.waitForCondition(
              () =>
                page.page.children
                  .find(child => child.component === "Highlights")
                  ?.items[0]?.image?.src.startsWith("moz-page-thumb://"),
              "The open AITab receives the recovered thumbnail",
              // Capturing the thumbnail can outlast the default 5 seconds on
              // slow builds.
              100,
              300
            );
            await page.updateComplete;
            const highlights =
              page.shadowRoot.querySelector("aitab-highlights");
            await highlights.updateComplete;
            const image = highlights.shadowRoot.querySelector("aitab-image");
            let img;
            await ContentTaskUtils.waitForCondition(() => {
              img = image.shadowRoot.querySelector(
                "img:not(.aitab-image-pending)"
              );
              return image.matches(":state(failed)") || img;
            }, "The recovered thumbnail is shown or hidden");
            if (!img) {
              throw new Error("The recovered thumbnail is hidden");
            }
            Assert.equal(
              img.naturalWidth,
              width,
              "The thumbnail is captured at the Smart Page capture width"
            );
          }
        );
      }
    );
  });
});

/**
 * Builds a page whose two highlights share one source preview.
 *
 * @param {string} heading - The AITab heading.
 * @param {string} imageUrl - The original preview URL.
 * @returns {object} A stored A2UI surface.
 */
function makeHighlightsSurface(heading, imageUrl) {
  return {
    components: [
      {
        id: "root",
        component: "Page",
        header: "header",
        children: ["highlights"],
      },
      { id: "header", component: "Header", title: heading },
      {
        id: "highlights",
        component: "Highlights",
        title: "Source highlights",
        items: [
          {
            title: "First highlight",
            body: "First source detail.",
            image: { src: imageUrl },
          },
          {
            title: "Second highlight",
            body: "Second source detail.",
            image: { src: imageUrl },
          },
        ],
      },
    ],
    dataModel: {},
  };
}
