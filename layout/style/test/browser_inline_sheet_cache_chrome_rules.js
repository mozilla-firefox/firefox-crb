/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const TEST_DIR = getRootDirectory(gTestPath);
const GREEN = "0,255,0";
const RED = "255,0,0";

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["layout.css.test.inline-sheet-cache", true]],
  });
});

add_task(
  async function test_chrome_parsed_sheet_not_reused_without_chrome_rules() {
    const url = TEST_DIR + "chrome_only_style_1.svg";

    Assert.equal(await centerColor(url), GREEN, "The chrome: image gets them");
    Assert.equal(
      await centerColor(await asDataURL(url)),
      RED,
      "A data: image with the same <style> doesn't"
    );
  }
);

add_task(
  async function test_sheet_parsed_without_chrome_rules_not_reused_with_them() {
    const url = TEST_DIR + "chrome_only_style_2.svg";

    Assert.equal(
      await centerColor(await asDataURL(url)),
      RED,
      "The data: image doesn't get them"
    );
    Assert.equal(
      await centerColor(url),
      GREEN,
      "A chrome: image with the same <style> still does"
    );
  }
);

/**
 * @param {string} url - A chrome: URL of an SVG test file.
 * @returns {Promise<string>} A data: URL with the same SVG.
 */
async function asDataURL(url) {
  const source = await (await fetch(url)).text();
  return `data:image/svg+xml,${encodeURIComponent(source)}`;
}

/**
 * Draws an image in the browser window and reads its center pixel.
 *
 * @param {string} src - The image's URL.
 * @returns {Promise<string>} The pixel's "r,g,b".
 */
async function centerColor(src) {
  const image = document.createElementNS("http://www.w3.org/1999/xhtml", "img");
  image.src = src;
  await image.decode();
  const canvas = document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "canvas"
  );
  canvas.width = canvas.height = 10;
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0);
  return [...context.getImageData(5, 5, 1, 1).data.slice(0, 3)].join(",");
}
