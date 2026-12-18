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
    await storeTextBlockPage(slug, imageUrl);
  });

  afterEach(async () => {
    await AITabStore.deleteBySlug(slug);
  });

  it("shows the smallest image the widest render allows", async () => {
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
    const { width } = captured16x9Size();
    const { height } = smallestEligibleAITabImageSize();
    await storeTestThumbnail(aitabThumbnailKey(imageUrl), width, height - 1);

    const { shown, display } = await openPageAndWaitForImage(slug);

    Assert.ok(!shown, "The image is hidden");
    Assert.equal(display, "none", "The text block drops the image's space");
  });

  describe("when the upscale pref is lowered", () => {
    usePrefs([["browser.smartwindow.aitab.maxImageUpscalePercent", 100]]);

    it("shows a 16:9 image captured at the widest render", async () => {
      const { width, height } = captured16x9Size();
      await storeTestThumbnail(aitabThumbnailKey(imageUrl), width, height);

      const { shown } = await openPageAndWaitForImage(slug);

      Assert.ok(shown, "The image is shown");
    });

    it("hides an image the default limit would show", async () => {
      const { width, height } = smallestEligibleAITabImageSize();
      await storeTestThumbnail(aitabThumbnailKey(imageUrl), width - 1, height);

      const { shown } = await openPageAndWaitForImage(slug);

      Assert.ok(!shown, "The image is hidden");
    });
  });

  describe("when the capture width pref is lowered", () => {
    usePrefs([["browser.smartwindow.aitab.imageCaptureWidth", 400]]);

    it("hides a text block image captured at the narrower width", async () => {
      const { width, height } = captured16x9Size(400);
      await storeTestThumbnail(aitabThumbnailKey(imageUrl), width, height);

      const { shown, display } = await openPageAndWaitForImage(slug);

      Assert.ok(!shown, "The image is hidden");
      Assert.equal(display, "none", "The text block drops the image's space");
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
      rows[0].nameFillsRowHeader,
      "The row title fills the space the image would have taken"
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

describe("AITab highlight images", () => {
  usePrefs([["browser.smartwindow.aitab.enabled", true]]);
  let slug;
  let imageUrls;

  beforeEach(async () => {
    slug = `aitab-highlight-images-${crypto.randomUUID()}`;
    imageUrls = [
      `https://example.com/${slug}-first.png`,
      `https://example.com/${slug}-second.png`,
    ];
    await storeHighlightsPage(slug, imageUrls);
  });

  afterEach(async () => {
    await AITabStore.deleteBySlug(slug);
  });

  it("lets a highlight's text take the place of an image too small to show", async () => {
    const { width, height } = smallestEligibleAITabImageSize(532);
    await storeTestThumbnail(aitabThumbnailKey(imageUrls[0]), width, height);
    await storeTestThumbnail(
      aitabThumbnailKey(imageUrls[1]),
      width - 1,
      height
    );

    const [illustrated, rejected] =
      await openPageAndWaitForHighlightImages(slug);

    Assert.ok(illustrated.shown, "The first highlight's image is shown");
    Assert.ok(
      !illustrated.textSpansRow,
      "The first highlight's text sits beside its image"
    );
    Assert.ok(!rejected.shown, "The second highlight's image is hidden");
    Assert.ok(
      rejected.textSpansRow,
      "The second highlight's text spans the row"
    );
  });
});

describe("AITab image cache key", () => {
  usePrefs([["browser.smartwindow.aitab.enabled", true]]);
  let slug;

  afterEach(async () => {
    await AITabStore.deleteBySlug(slug);
  });

  it("keeps the fragment a source image URL already has", async () => {
    slug = `aitab-image-fragment-${crypto.randomUUID()}`;
    const imageUrl = `https://example.com/${slug}.png#crop=top`;
    await storeTextBlockPage(slug, imageUrl);
    const { width, height } = captured16x9Size();
    await storeTestThumbnail(`${imageUrl}&aitab-w${width}`, width, height);

    const { shown } = await openPageAndWaitForImage(slug);

    Assert.ok(shown, "The thumbnail cached under both fragments is shown");
  });

  it("falls back to a thumbnail cached under the source URL when capture fails", async () => {
    slug = `aitab-image-fallback-${crypto.randomUUID()}`;
    const imageUrl = `https://example.com/${slug}.png`;
    await storeTextBlockPage(slug, imageUrl);
    // Tests run with thumbnail capturing disabled, so the new capture fails.
    const { width, height } = smallestEligibleAITabImageSize();
    await storeTestThumbnail(imageUrl, width, height);

    const { shown } = await openPageAndWaitForImage(slug);

    Assert.ok(shown, "The thumbnail cached under the source URL is shown");
  });
});

/**
 * Stores a page with one body block, illustrated by source previews.
 *
 * @param {string} slug - The page's slug.
 * @param {object} block - The A2UI body component.
 * @param {Array<?string>} imageUrls - The sources' og:image URLs.
 */
async function storePage(slug, block, imageUrls) {
  await AITabStore.create({
    slug,
    convId: slug,
    title: "Images",
    components: {
      surface: {
        components: [
          {
            id: "root",
            component: "Page",
            header: "header",
            children: [block.id],
          },
          { id: "header", component: "Header", title: "Images" },
          block,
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
 * Stores a page with one text block illustrated by a source preview.
 *
 * @param {string} slug - The page's slug.
 * @param {string} imageUrl - The source's og:image URL.
 */
function storeTextBlockPage(slug, imageUrl) {
  return storePage(
    slug,
    {
      id: "text",
      component: "TextBlock",
      lead: "Shirakawa-go",
      image: { src: imageUrl },
      image_position: "left",
    },
    [imageUrl]
  );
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
function storeTablePage(slug, imageUrls) {
  return storePage(
    slug,
    {
      id: "table",
      component: "RankedTable",
      columns: [{ key: "name", label: "Name", type: "text", role: "title" }],
      rows: imageUrls.map((imageUrl, index) => ({
        name: `Shoe ${index + 1}`,
        ...(imageUrl && { image: { src: imageUrl } }),
      })),
    },
    imageUrls
  );
}

/**
 * Opens a stored table page and waits until every row image is shown or
 * hidden.
 *
 * @param {string} slug - The stored page's slug.
 * @returns {Promise<Array<{hasImage: boolean, shown: boolean,
 *   nameFillsRowHeader: boolean}>>} Per row, whether it renders an image,
 *   whether that image is shown, and whether its title fills the row
 *   header.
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
        return (
          headers.length &&
          headers
            .map(header => header.querySelector("aitab-image"))
            .filter(Boolean)
            .every(settled)
        );
      }, "Every row image is shown or hidden");

      Assert.greater(content.innerWidth, 900, "The page is wide");
      return headers.map(header => {
        const image = header.querySelector("aitab-image");
        const name = header.querySelector(".aitab-table-name-cell");
        const nameRect = name.getBoundingClientRect();
        const groupRect = name.parentElement.getBoundingClientRect();
        return {
          hasImage: !!image,
          shown: !!image && !!shownImage(image),
          nameFillsRowHeader:
            nameRect.top === groupRect.top &&
            nameRect.left === groupRect.left &&
            nameRect.right === groupRect.right,
        };
      });
    })
  );
}

/**
 * Stores a page with a titled Highlights block of two statements, each
 * illustrated by its own source preview.
 *
 * @param {string} slug - The page's slug.
 * @param {string[]} imageUrls - The statements' og:image URLs.
 */
function storeHighlightsPage(slug, imageUrls) {
  return storePage(
    slug,
    {
      id: "highlights",
      component: "Highlights",
      title: "What stands out",
      items: imageUrls.map((imageUrl, index) => ({
        title: `Statement ${index + 1}`,
        body: "Its body.",
        image: { src: imageUrl },
      })),
    },
    imageUrls
  );
}

/**
 * Opens a stored Highlights page and waits until every image is shown or
 * hidden.
 *
 * @param {string} slug - The stored page's slug.
 * @returns {Promise<Array<{shown: boolean, textSpansRow: boolean}>>} Per
 *   highlight, whether its image is shown and whether its text spans the row.
 */
function openPageAndWaitForHighlightImages(slug) {
  return BrowserTestUtils.withNewTab(`about:smartpage?page=${slug}`, browser =>
    SpecialPowers.spawn(browser, [], async () => {
      await content.customElements.whenDefined("aitab-page");
      const page = content.document.querySelector("aitab-page").wrappedJSObject;
      const shownImage = image =>
        image.shadowRoot.querySelector("img:not(.aitab-image-pending)");
      let rows = [];
      // Images arrive with the thumbnails, after the page first renders.
      await ContentTaskUtils.waitForCondition(() => {
        rows = [
          ...(page.shadowRoot
            ?.querySelector("aitab-highlights")
            ?.shadowRoot?.querySelectorAll(".aitab-highlight") ?? []),
        ];
        return (
          rows.length &&
          rows.every(row => {
            const image = row.querySelector("aitab-image");
            return (
              image?.src &&
              (image.matches(":state(failed)") || shownImage(image))
            );
          })
        );
      }, "Every highlight image is shown or hidden");

      if (content.innerWidth <= 900) {
        throw new Error("Highlights only put images beside text above 900px");
      }
      return rows.map(row => {
        const text = row.querySelector(".aitab-highlight-text-group");
        return {
          shown: !!shownImage(row.querySelector("aitab-image")),
          textSpansRow:
            text.getBoundingClientRect().width ===
            row.getBoundingClientRect().width,
        };
      });
    })
  );
}
