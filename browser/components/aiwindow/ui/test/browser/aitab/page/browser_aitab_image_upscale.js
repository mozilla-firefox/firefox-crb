/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

describe("AITab image upscale limit", () => {
  usePrefs([["browser.smartwindow.aitab.enabled", true]]);
  let slug;
  let imageUrl;

  beforeEach(async () => {
    slug = `aitab-image-upscale-${crypto.randomUUID()}`;
    imageUrl = `https://example.com/${slug}.png`;
    await AITabStore.create({
      slug,
      convId: slug,
      title: "Upscale limit",
      components: { surface: makeTextBlockSurface(imageUrl) },
      context: { urlsUsed: [{ url: "https://example.com/", imageUrl }] },
    });
  });

  afterEach(async () => {
    await AITabStore.deleteBySlug(slug);
  });

  it("shows a source image captured for the widest render on this display", async () => {
    const { width, height } = smallestEligibleAITabImageSize();
    await storeTestThumbnail(aitabThumbnailKey(imageUrl), width, height);

    const { shown } = await openPageAndWaitForImage(slug);

    Assert.ok(shown, "The image is shown");
  });

  it("hides an image one pixel narrower than the widest render allows", async () => {
    const { width, height } = smallestEligibleAITabImageSize();
    await storeTestThumbnail(aitabThumbnailKey(imageUrl), width - 1, height);

    const { shown, display } = await openPageAndWaitForImage(slug);

    Assert.ok(!shown, "The image is hidden");
    Assert.equal(display, "none", "The text block drops the image's space");
  });

  it("hides a wide image too short to fill the widest render", async () => {
    const { width, height } = smallestEligibleAITabImageSize();
    await storeTestThumbnail(
      aitabThumbnailKey(imageUrl),
      width * 2,
      Math.floor(height / 2)
    );

    const { shown, display } = await openPageAndWaitForImage(slug);

    Assert.ok(!shown, "The image is hidden");
    Assert.equal(display, "none", "The text block drops the image's space");
  });

  describe("when the upscale pref is lowered", () => {
    usePrefs([["browser.smartwindow.aitab.maxImageUpscalePercent", 100]]);

    it("hides an image the default limit would show", async () => {
      const { width, height } = smallestEligibleAITabImageSize();
      await storeTestThumbnail(aitabThumbnailKey(imageUrl), width - 1, height);

      const { shown } = await openPageAndWaitForImage(slug);

      Assert.ok(!shown, "The image is hidden");
    });
  });

  describe("when the render width pref is lowered", () => {
    usePrefs([["browser.smartwindow.aitab.maxImageRenderWidth", 400]]);

    it("shows an image captured for the narrower render", async () => {
      const { width, height } = smallestEligibleAITabImageSize();
      await storeTestThumbnail(aitabThumbnailKey(imageUrl), width, height);

      const { shown } = await openPageAndWaitForImage(slug);

      Assert.ok(shown, "The image is shown");
    });
  });
});

describe("AITab table images", () => {
  usePrefs([["browser.smartwindow.aitab.enabled", true]]);
  let slug;
  let imageUrls;

  beforeEach(async () => {
    slug = `aitab-table-images-${crypto.randomUUID()}`;
    imageUrls = [
      `https://example.com/${slug}-first.png`,
      `https://example.com/${slug}-second.png`,
    ];
  });

  afterEach(async () => {
    await AITabStore.deleteBySlug(slug);
  });

  it("shows a row image too small for a text block but big enough for the table", async () => {
    await storeTablePage(slug, imageUrls);
    const { width, height } = smallestEligibleAITabImageSize(144);
    await storeTestThumbnail(aitabThumbnailKey(imageUrls[0]), width, height);
    await storeTestThumbnail(aitabThumbnailKey(imageUrls[1]), width, height);

    const rows = await openPageAndWaitForTableImages(slug);

    Assert.ok(rows[0].shown, "The first row's image is shown");
    Assert.ok(rows[1].shown, "The second row's image is shown");
  });

  it("lets the row title take the image's place when the image is too small", async () => {
    await storeTablePage(slug, imageUrls);
    const { width, height } = smallestEligibleAITabImageSize(144);
    await storeTestThumbnail(
      aitabThumbnailKey(imageUrls[0]),
      width - 1,
      height
    );
    await storeTestThumbnail(aitabThumbnailKey(imageUrls[1]), width, height);

    const rows = await openPageAndWaitForTableImages(slug);

    Assert.ok(!rows[0].shown, "The too-small image is hidden");
    Assert.ok(
      rows[0].nameStartsRowHeader,
      "The row title starts where the image would have been"
    );
    Assert.ok(rows[1].shown, "The other row keeps its image");
  });

  it("keeps a row's image when another row has none", async () => {
    await storeTablePage(slug, [imageUrls[0], null]);
    const { width, height } = smallestEligibleAITabImageSize(144);
    await storeTestThumbnail(aitabThumbnailKey(imageUrls[0]), width, height);

    const rows = await openPageAndWaitForTableImages(slug);

    Assert.ok(rows[0].shown, "The row with an image shows it");
    Assert.ok(!rows[1].hasImage, "The row without one renders no image");
  });
});

/**
 * Builds a page with one text block illustrated by a source preview.
 *
 * @param {string} imageUrl - The source's og:image URL.
 * @returns {object} A stored A2UI surface.
 */
function makeTextBlockSurface(imageUrl) {
  return {
    components: [
      { id: "root", component: "Page", header: "header", children: ["text"] },
      { id: "header", component: "Header", title: "Upscale limit" },
      {
        id: "text",
        component: "TextBlock",
        lead: "Shirakawa-go",
        image: { src: imageUrl },
        image_position: "left",
      },
    ],
    dataModel: {},
  };
}

/**
 * Opens a stored page and waits until its image is shown or hidden.
 *
 * @param {string} slug - The stored page's slug.
 * @returns {Promise<{shown: boolean, display: string}>} Whether the image is
 *   shown, and the computed display of its element in the text block.
 */
function openPageAndWaitForImage(slug) {
  return BrowserTestUtils.withNewTab(`about:smartpage?page=${slug}`, browser =>
    SpecialPowers.spawn(browser, [], async () => {
      await content.customElements.whenDefined("aitab-page");
      const page = content.document.querySelector("aitab-page").wrappedJSObject;
      const shownImage = image =>
        image.shadowRoot.querySelector("img:not(.aitab-image-pending)");
      let image;
      // The image arrives with the thumbnails, after the page first renders.
      await ContentTaskUtils.waitForCondition(() => {
        image = page.shadowRoot
          ?.querySelector("aitab-text-block")
          ?.shadowRoot?.querySelector("aitab-image");
        return (
          image?.src && (image.matches(":state(failed)") || shownImage(image))
        );
      }, "The page's image is shown or hidden");
      return {
        shown: !!shownImage(image),
        display: content.getComputedStyle(image).display,
      };
    })
  );
}

/**
 * Stores a page with a two-row ranked table, each row illustrated by its own
 * source preview, or by none where the URL is null.
 *
 * @param {string} slug - The page's slug.
 * @param {Array<?string>} imageUrls - The rows' og:image URLs.
 */
async function storeTablePage(slug, imageUrls) {
  const rows = imageUrls.map((imageUrl, index) => ({
    name: `Shoe ${index + 1}`,
    ...(imageUrl && { image: { src: imageUrl } }),
  }));
  await AITabStore.create({
    slug,
    convId: slug,
    title: "Shoes",
    components: {
      surface: {
        components: [
          {
            id: "root",
            component: "Page",
            header: "header",
            children: ["table"],
          },
          { id: "header", component: "Header", title: "Shoes" },
          {
            id: "table",
            component: "RankedTable",
            columns: [
              { key: "name", label: "Name", type: "text", role: "title" },
            ],
            rows,
          },
        ],
        dataModel: {},
      },
    },
    context: {
      urlsUsed: imageUrls
        .filter(Boolean)
        .map(imageUrl => ({ url: "https://example.com/", imageUrl })),
    },
  });
}

/**
 * Opens a stored table page and waits until every row image is shown or
 * hidden.
 *
 * @param {string} slug - The stored page's slug.
 * @returns {Promise<Array<{hasImage: boolean, shown: boolean,
 *   nameStartsRowHeader: boolean}>>} Per row, whether it renders an image,
 *   whether that image is shown, and whether its title starts at the row
 *   header's edge.
 */
function openPageAndWaitForTableImages(slug) {
  return BrowserTestUtils.withNewTab(`about:smartpage?page=${slug}`, browser =>
    SpecialPowers.spawn(browser, [], async () => {
      await content.customElements.whenDefined("aitab-page");
      const page = content.document.querySelector("aitab-page").wrappedJSObject;
      const shownImage = image =>
        image.shadowRoot.querySelector("img:not(.aitab-image-pending)");
      const settled = image =>
        image.src && (image.matches(":state(failed)") || shownImage(image));
      let headers = [];
      // Images arrive with the thumbnails, after the page first renders.
      await ContentTaskUtils.waitForCondition(() => {
        headers = [
          ...(page.shadowRoot
            ?.querySelector("aitab-table")
            ?.shadowRoot?.querySelectorAll('th[scope="row"]') ?? []),
        ];
        const images = headers
          .map(header => header.querySelector("aitab-image"))
          .filter(Boolean);
        return images.length && images.every(settled);
      }, "Every row image is shown or hidden");

      Assert.greater(content.innerWidth, 900, "The page is wide");
      return headers.map(header => {
        const image = header.querySelector("aitab-image");
        const name = header.querySelector(".aitab-table-name-cell");
        return {
          hasImage: !!image,
          shown: !!image && !!shownImage(image),
          nameStartsRowHeader:
            name.getBoundingClientRect().left ===
            name.parentElement.getBoundingClientRect().left,
        };
      });
    })
  );
}
