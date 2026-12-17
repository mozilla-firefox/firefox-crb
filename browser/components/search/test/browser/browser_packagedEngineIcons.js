/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Tests that the icons of app-provided engines which are packaged with the
 * application can be displayed from the URL of the packaged file.
 */

"use strict";

add_task(async function test_packaged_icons_load() {
  let numPackaged = 0;
  for (let engine of await SearchService.getAppProvidedEngines()) {
    let url = await engine.getIconURL();
    if (!url?.startsWith("resource:")) {
      continue;
    }
    numPackaged++;

    let img = document.createElementNS("http://www.w3.org/1999/xhtml", "img");
    let loaded = new Promise((resolve, reject) => {
      img.addEventListener("load", resolve, { once: true });
      img.addEventListener(
        "error",
        () => reject(new Error(`Failed to load ${url}`)),
        { once: true }
      );
    });
    img.src = url;
    document.documentElement.appendChild(img);
    await loaded;
    Assert.greater(
      img.naturalWidth,
      0,
      `Should have loaded the packaged icon of ${engine.id}`
    );
    img.remove();

    Assert.stringMatches(
      await engine.getIconDataURL(),
      /^data:image\/(?:png|x-icon|gif|jpeg);base64,/,
      `Should have a data URL with the type of the packaged icon of ${engine.id}`
    );
  }

  Assert.greater(numPackaged, 0, "Should have tested packaged icons");
});
