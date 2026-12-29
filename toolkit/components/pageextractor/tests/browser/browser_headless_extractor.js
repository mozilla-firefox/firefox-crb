/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/**
 * Tests basic headless content extraction. The page is loaded in the background and
 * the content is extracted.
 */
add_task(async function test_headless_extraction() {
  const { PageExtractorParent } = ChromeUtils.importESModule(
    "resource://gre/actors/PageExtractorParent.sys.mjs"
  );
  const { html } = MLTestUtils.serveHTML();
  const { url, cleanup } = html`
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>Headless Document</title>
      </head>
      <body>
        <div>This is a headless document</div>
      </body>
    </html>
  `;

  const result = await PageExtractorParent.getHeadlessExtractor({
    urlString: url,
    callback: async pageExtractor => pageExtractor.getText(),
  });

  is(
    result.text,
    "This is a headless document",
    "The page's content is extracted"
  );

  await cleanup();
});

/**
 * Test what happens on a 404 page.
 */
add_task(async function test_headless_extraction_404() {
  const { PageExtractorParent } = ChromeUtils.importESModule(
    "resource://gre/actors/PageExtractorParent.sys.mjs"
  );
  const { html } = MLTestUtils.serveHTML({ code: 404 });
  const { url, cleanup } = html`
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>404 not found</title>
      </head>
      <body>
        <div>404 page not found.</div>
      </body>
    </html>
  `;

  const result = await PageExtractorParent.getHeadlessExtractor({
    urlString: url,
    callback: async pageExtractor => pageExtractor.getText(),
  });

  is(
    result.text,
    "404 page not found.",
    "The page's content is extracted even if it's a 404"
  );

  await cleanup();
});

/**
 * A page that never responds must not leave the extractor waiting forever.
 */
add_task(async function test_headless_extraction_never_loads() {
  const { PageExtractorParent } = ChromeUtils.importESModule(
    "resource://gre/actors/PageExtractorParent.sys.mjs"
  );

  await SpecialPowers.pushPrefEnv({
    set: [["browser.ml.pageExtractor.headlessTimeoutMs", 500]],
  });

  const { url, cleanup } = MLTestUtils.serveStalledPage();
  await Assert.rejects(
    PageExtractorParent.getHeadlessExtractor({
      urlString: url,
      callback: () =>
        ok(false, "The callback must not run for a page that never loaded."),
    }),
    /did not load in a headless browser within 500ms/,
    "The extractor gives up on a stalled page."
  );
  await cleanup();

  await SpecialPowers.popPrefEnv();
});

/**
 * A caller's load timeout takes the place of the pref.
 */
add_task(async function test_headless_extraction_load_timeout_option() {
  const { PageExtractorParent } = ChromeUtils.importESModule(
    "resource://gre/actors/PageExtractorParent.sys.mjs"
  );

  await SpecialPowers.pushPrefEnv({
    set: [["browser.ml.pageExtractor.headlessTimeoutMs", 60 * 60 * 1000]],
  });

  const { url, cleanup } = MLTestUtils.serveStalledPage();
  try {
    await Assert.rejects(
      PageExtractorParent.getHeadlessExtractor({
        urlString: url,
        loadTimeoutMs: 500,
        callback: () =>
          ok(false, "The callback must not run for a page that never loaded."),
      }),
      /did not load in a headless browser within 500ms/,
      "The stalled page times out after the caller's load timeout."
    );
  } finally {
    await cleanup();
    await SpecialPowers.popPrefEnv();
  }
});

/**
 * Bot detection answers the request with a redirect to a challenge page on
 * another host, so the article never arrives.
 *
 *   example.com/article ──▶ challenge host   ("Verify you are human")
 *
 * The caller is told that the site blocked the read. A timeout would look like
 * a slow site that is worth trying again.
 */
add_task(async function test_headless_extraction_cross_site_redirect() {
  const challenge = servePage(Site.offSite).html`<p>Verify you are human.</p>`;

  await Assert.rejects(
    readPage(servePage().redirectsTo(challenge), {
      deadlineAt: challenge,
      callback: () =>
        ok(false, "The callback must not run for a page redirected off-site."),
    }),
    error =>
      error.name === "BlockedError" &&
      error.message.includes(`ended up at ${challenge.url}`),
    "The cross-site redirect is reported as a block, not a timeout."
  );
});

/**
 * A "click here if you are not redirected" page sends the browser on with a
 * script or a meta refresh. The page it leads to has the content, so that is
 * the one to read.
 *
 *   example.com/landing ──▶ example.com/article   (read this one)
 */
add_task(async function test_headless_extraction_same_site_self_redirect() {
  const article = servePage().html`<p>The article.</p>`;

  for (const via of [
    "meta refresh",
    "location.replace",
    "location.assign",
    "location.href",
  ]) {
    const result = await readPage(
      servePage().navigatesTo(article, { via })
        .html`<p>Taking you to the article.</p>`,
      { callback: pageExtractor => pageExtractor.getText() }
    );
    // The two pages carry different text, so this also rules out the read
    // having come from the page that sent the browser on.
    is(
      result.text,
      "The article.",
      `${via}: the page the redirect lands on is the one read.`
    );
  }
});

/**
 * A site can also serve the article first, and then send the browser to a
 * challenge page with a script or a meta refresh. The read may have begun by
 * then. Either way, the caller is told that the site blocked it.
 *
 *   example.com/article ──▶ challenge host   (replaces the article)
 */
add_task(async function test_headless_extraction_client_side_redirect() {
  const challenge = servePage(Site.offSite).html`<p>Verify you are human.</p>`;

  for (const via of [
    "meta refresh",
    "location.replace",
    "location.assign",
    "location.href",
  ]) {
    let readBegan = false;
    let documentReplaced = false;
    await Assert.rejects(
      readPage(
        servePage().navigatesTo(challenge, { via }).html`<p>The article.</p>`,
        {
          callback: async pageExtractor => {
            readBegan = true;
            // A meta refresh only runs once the page has loaded, so the read
            // can be handed a live actor.
            await TestUtils.waitForCondition(() => {
              try {
                return !pageExtractor.browsingContext;
              } catch {
                // The actor went with the document it was bound to.
                return true;
              }
            }, `The ${via} redirect should replace the document being read.`);
            documentReplaced = true;
            return pageExtractor.getText();
          },
        }
      ),
      error =>
        error.name === "BlockedError" &&
        error.message.includes(`navigated to ${challenge.url}`),
      `${via} off-site is reported as a block without waiting out the deadline.`
    );
    // Either ordering is fine, but a read that began must have lost its
    // document.
    ok(
      !readBegan || documentReplaced,
      `${via}: any read that began lost its document to the redirect.`
    );
  }
});

/**
 * A "your download will start shortly" page sends the browser at a file on a
 * mirror. The browser saves the file, so the page stays where it is:
 *
 *   example.com/download ──▶ mirror/installer.bin   (never becomes a page)
 *
 * If that page is then too slow to get ready, the caller is told it timed out.
 * It must not be told that the site blocked the read. The mirror answers 204
 * here, because a real download would be saved to the profile.
 */
add_task(async function test_headless_extraction_offsite_download_timeout() {
  const { PageExtractorParent } = ChromeUtils.importESModule(
    "resource://gre/actors/PageExtractorParent.sys.mjs"
  );
  const file = servePage(Site.offSite).answersNoContent();
  const page = servePage().navigatesTo(file, { when: "load" })
    .html`<p>Your download will start shortly.</p>`;

  const read = readPage(page, {
    // Keeps the page from becoming ready before the deadline is expired.
    settleDelayMs: 60 * 60 * 1000,
    callback: () =>
      ok(false, "The callback must not run for a page that never got ready."),
  });
  const browsingContext = await file.loadEnded;
  is(
    browsingContext.currentURI.spec,
    page.url,
    "The page stayed in place after starting its download."
  );
  PageExtractorParent.expireHeadlessLoadsForTesting();

  await Assert.rejects(
    read,
    error => error.name === "TimeoutError",
    "The slow page is reported as a timeout, not as a block."
  );
});

/**
 * The same download page gets read, and then the caller fails for a reason of
 * its own. The caller sees that failure, not a claim that the site blocked it.
 */
add_task(async function test_headless_extraction_offsite_download_error() {
  const file = servePage(Site.offSite).answersNoContent();
  const page = servePage().navigatesTo(file, { when: "load" })
    .html`<p>Your download will start shortly.</p>`;

  await Assert.rejects(
    readPage(page, {
      callback: async pageExtractor => {
        await file.loadEnded;
        const { text } = await pageExtractor.getText();
        is(
          text,
          "Your download will start shortly.",
          "The page can still be read after it started its download."
        );
        throw new Error("The caller could not use the page.");
      },
    }),
    error =>
      error.name === "Error" &&
      error.message === "The caller could not use the page.",
    "The caller's own error reaches it unchanged."
  );
});

/**
 * Download pages move on to a "thanks for downloading" page on their own site.
 *
 *   example.com/download ──▶ mirror/installer.bin   (never becomes a page)
 *                        └─▶ example.com/thanks     (still loading)
 *
 * If the caller fails while that second page loads, it must not be told that
 * the mirror blocked the read.
 */
add_task(
  async function test_headless_extraction_offsite_download_then_same_site_load() {
    const file = servePage(Site.offSite).answersNoContent();
    const thanks = servePage().heldUntilReleased()
      .html`<p>Thanks for downloading.</p>`;
    const page = servePage().navigatesTo(file, { when: "DOMContentLoaded" })
      .html`<p>Your download will start shortly.</p>`;

    try {
      await Assert.rejects(
        readPage(page, {
          callback: async pageExtractor => {
            const browsingContext = await file.loadEnded;
            await SpecialPowers.spawn(browsingContext, [thanks.url], href => {
              content.location.href = href;
            });
            await thanks.requested;
            const { text } = await pageExtractor.getText();
            is(
              text,
              "Your download will start shortly.",
              "The page is read while it loads the next page of the site."
            );
            throw new Error("The caller could not use the page.");
          },
        }),
        error =>
          error.name === "Error" &&
          error.message === "The caller could not use the page.",
        "The caller's own error reaches it unchanged."
      );
    } finally {
      await thanks.release();
    }
  }
);

/**
 * Single-page apps change the address without loading a page, like a mail
 * client opening a message. If that were mistaken for leaving the site, these
 * apps would be reported as blocked.
 */
add_task(async function test_headless_extraction_history_api() {
  for (const [via, address] of [
    ["history.pushState", "/pushed-by-the-page"],
    ["history.replaceState", "/replaced-by-the-page"],
    ["location.hash", "#moved-by-the-page"],
  ]) {
    const read = await readPage(
      servePage().rewritesAddress({ via, to: address })
        .html`<p>A single-page app.</p>`,
      {
        callback: async pageExtractor => ({
          text: (await pageExtractor.getText())?.text,
          address: pageExtractor.browsingContext.currentURI.spec,
        }),
      }
    );
    // Without this the task would pass whether or not the page ever called
    // the API, which is the whole point of the case.
    ok(
      read.address.endsWith(address),
      `${via} moved the address to ${address}, so the API ran.`
    );
    is(
      read.text,
      "A single-page app.",
      `${via}: the page is still read after rewriting its address.`
    );
  }
});

/**
 * A site sends the browser to a challenge page, and while that loads, its own
 * scripts keep running and move the app to another view.
 *
 *   example.com/article ──▶ challenge host   (slow to answer)
 *                       └─▶ example.com/article/a-view   (address only)
 *
 * The caller hears that it was blocked as soon as the challenge page arrives.
 * The address change must not make the read forget where the page is headed and
 * wait out its deadline.
 */
add_task(async function test_headless_extraction_history_api_during_block() {
  for (const rewrite of ["pushState", "replaceState"]) {
    const challenge = servePage(Site.offSite).heldUntilReleased()
      .html`<p>Verify you are human.</p>`;
    const page = servePage().html`
      <p>The article.</p>
      <script>
        addEventListener("DOMContentLoaded", () => {
          location.href = ${JSON.stringify(challenge.url)};
          history.${rewrite}({}, "", "/a-view");
        });
      </script>
    `;

    const read = readPage(page, {
      callback: () =>
        ok(false, "The callback must not run for a page that is leaving."),
    });
    ok(
      await challenge.readyWhileHeld(),
      `${rewrite}: the article got ready while the challenge was held.`
    );
    is(
      (await challenge.requested).currentURI.filePath,
      "/a-view",
      `${rewrite}: the article moved to another view.`
    );
    await challenge.release();
    await Assert.rejects(
      read,
      error =>
        error.name === "BlockedError" &&
        error.message.includes(`navigated to ${challenge.url}`),
      `${rewrite}: the block is reported without waiting out the deadline.`
    );
  }
});

/**
 * News front pages reload themselves every few minutes, long after a read has
 * given up. Waiting for that reload would end in a timeout, although the page
 * was ready all along.
 */
add_task(async function test_headless_extraction_long_self_refresh() {
  const newsPage = servePage().html`<p>The news, as of a minute ago.</p>`;

  for (const [page, mechanism] of [
    [newsPage.refreshMeta("300"), '<meta http-equiv="refresh" content="300">'],
    [newsPage.refreshHeader("300"), "Refresh: 300"],
    [
      newsPage.refreshMeta("0x").refreshHeader("300"),
      '<meta http-equiv="refresh" content="0x"> beside Refresh: 300',
    ],
  ]) {
    const read = await readPage(page, {
      callback: async pageExtractor => ({
        text: (await pageExtractor.getText())?.text,
        refreshPending: await SpecialPowers.spawn(
          pageExtractor.browsingContext,
          [],
          () => docShell.QueryInterface(Ci.nsIRefreshURI).refreshPending
        ),
      }),
    });
    // Without this the task would pass whether or not the page ever scheduled
    // its refresh, which is the whole point of the case.
    ok(read.refreshPending, `${mechanism} scheduled a refresh.`);
    is(
      read.text,
      "The news, as of a minute ago.",
      `${mechanism}: the page is read without waiting for its refresh.`
    );
  }
});

/**
 * A known failure. The news page also declares an immediate refresh with a
 * broken URL. The browser ignores that one, but the read still expects the page
 * to be replaced right away, and waits until it times out.
 */
add_task(async function test_headless_extraction_unparsable_refresh_url() {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.ml.pageExtractor.headlessTimeoutMs", 500]],
  });

  let text;
  try {
    ({ text } = await readPage(
      servePage().refreshMeta("0; url=https://[").refreshHeader("300")
        .html`<p>The news, as of a minute ago.</p>`,
      { callback: pageExtractor => pageExtractor.getText() }
    ));
  } catch (error) {
    // Only the timeout from waiting on the dropped refresh is the known
    // failure; anything else must fail the test rather than hide behind it.
    if (error?.name !== "TimeoutError") {
      throw error;
    }
    info(`The read timed out: ${error.message}`);
  }
  // TODO (Bug 2075047) - The docshell does not expose which refreshes it
  // scheduled, so the dropped declaration cannot be told apart from them.
  todo_is(
    text,
    "The news, as of a minute ago.",
    "The page is read without waiting on the dropped refresh."
  );

  await SpecialPowers.popPrefEnv();
});

/**
 * Two ports on localhost are usually two unrelated programs. A redirect from
 * one to the other has left the requested site, and a redirect within the same
 * port has not.
 */
add_task(async function test_headless_extraction_loopback_port() {
  const { HttpServer } = ChromeUtils.importESModule(
    "resource://testing-common/httpd.sys.mjs"
  );

  function serveHTML(response, body) {
    response.setHeader("Content-Type", "text/html; charset=utf-8", false);
    response.write(`<!DOCTYPE html><p>${body}</p>`);
  }

  const otherService = new HttpServer();
  otherService.registerPathHandler("/service", (request, response) =>
    serveHTML(response, "Another local service.")
  );
  otherService.start(-1);
  // eslint-disable-next-line sdl/no-insecure-url
  const otherServiceUrl = `http://localhost:${otherService.identity.primaryPort}/service`;

  const requested = new HttpServer();
  requested.registerPathHandler("/to-another-port", (request, response) => {
    response.setStatusLine(request.httpVersion, 302, "Found");
    response.setHeader("Location", otherServiceUrl);
  });
  requested.registerPathHandler("/to-another-path", (request, response) => {
    response.setStatusLine(request.httpVersion, 302, "Found");
    response.setHeader("Location", "/moved");
  });
  requested.registerPathHandler("/moved", (request, response) =>
    serveHTML(response, "The requested local service.")
  );
  requested.start(-1);
  // eslint-disable-next-line sdl/no-insecure-url
  const requestedOrigin = `http://localhost:${requested.identity.primaryPort}`;

  await Assert.rejects(
    readPage(`${requestedOrigin}/to-another-port`, {
      deadlineAt: otherServiceUrl,
      callback: () =>
        ok(false, "The callback must not run for a different local service."),
    }),
    error =>
      error.name === "BlockedError" && error.message.includes(otherServiceUrl),
    "A redirect to another port on the same loopback host is a block."
  );

  const result = await readPage(`${requestedOrigin}/to-another-path`, {
    callback: pageExtractor => pageExtractor.getText(),
  });
  is(
    result.text,
    "The requested local service.",
    "A redirect within the same loopback port is the requested site."
  );

  await new Promise(resolve => requested.stop(resolve));
  await new Promise(resolve => otherService.stop(resolve));
});

/**
 * Before serving a page, sites redirect from http to https, from example.com to
 * www.example.com, or to a mobile or language subdomain. It is still the same
 * site, and reporting a block would make ordinary pages unreadable.
 */
add_task(async function test_headless_extraction_same_site_redirects() {
  // HTTPS-First would upgrade the http requests before the server could.
  await SpecialPowers.pushPrefEnv({
    set: [["dom.security.https_first", false]],
  });

  const article = site => servePage(site).html`<p>The article.</p>`;

  const cases = [
    {
      name: "http to https upgrade",
      page: servePage(Site.insecure).redirectsTo(article(Site.requested)),
    },
    {
      name: "apex to www",
      page: servePage().redirectsTo(article(Site.www)),
    },
    {
      name: "www to apex",
      page: servePage(Site.www).redirectsTo(article(Site.requested)),
    },
    {
      name: "locale or mobile subdomain",
      page: servePage().redirectsTo(article(Site.subdomain)),
    },
    {
      name: "moved page on the same host",
      page: servePage().redirectsTo(article(Site.requested)),
    },
    {
      name: "https to http downgrade on a non-anonymous fetch",
      page: servePage().redirectsTo(article(Site.insecureWww)),
    },
    {
      name: "http apex to https www chain",
      page: servePage(Site.insecure).redirectsTo(
        servePage().redirectsTo(article(Site.www))
      ),
    },
  ];

  for (const { name, page } of cases) {
    const result = await readPage(page, {
      callback: async pageExtractor => pageExtractor.getText(),
    });
    is(
      result.text,
      "The article.",
      `${name}: the redirect stays on the requested site and the extraction completes.`
    );
  }

  await SpecialPowers.popPrefEnv();
});

/**
 * A cookie consent or sign-on host takes the request, then sends it back.
 *
 *   example.com ──▶ consent host ──▶ example.com/article   (read this one)
 *
 * Giving up as soon as the request leaves the site would make every site behind
 * such a host unreadable.
 */
add_task(async function test_headless_extraction_offsite_bounce() {
  const article = servePage().html`<p>The article.</p>`;
  const consent = servePage(Site.offSite).redirectsTo(article);

  const result = await readPage(servePage().redirectsTo(consent), {
    callback: pageExtractor => pageExtractor.getText(),
  });
  is(
    result.text,
    "The article.",
    "A chain that bounces off-site and back is read from where it landed."
  );
});

/**
 * example.com and example.org can belong to different people. A caller that
 * asked for one must not be handed the other's page.
 */
add_task(async function test_headless_extraction_same_name_other_domain() {
  const strangersPage = servePage(Site.sameNameOtherDomain)
    .html`<p>A page belonging to someone else.</p>`;

  await Assert.rejects(
    readPage(servePage().redirectsTo(strangersPage), {
      deadlineAt: strangersPage,
      callback: () =>
        ok(false, "The callback must not run for another registrable domain."),
    }),
    error =>
      error.name === "BlockedError" &&
      error.message.includes(strangersPage.url),
    "example.com to example.org is a block, not the same site."
  );
});

/**
 * Anyone can register a public domain with the same name as a company's
 * intranet host. A redirect from the intranet to that domain has left the
 * requested site, so the public page must not be read in its place.
 */
add_task(async function test_headless_extraction_intranet_name_collision() {
  // HTTPS-First would upgrade the http requests before the server could.
  await SpecialPowers.pushPrefEnv({
    set: [["dom.security.https_first", false]],
  });

  const publicNamesake = servePage(Site.intranetNameOnPublicDomain)
    .html`<p>The public site that shares the name.</p>`;

  await Assert.rejects(
    readPage(servePage(Site.intranet).redirectsTo(publicNamesake), {
      deadlineAt: publicNamesake,
      callback: () =>
        ok(
          false,
          "The callback must not run for a page that left the intranet host."
        ),
    }),
    error => error.name === "BlockedError",
    "The public domain reusing the intranet name is not the requested site."
  );

  await SpecialPowers.popPrefEnv();
});

/**
 * An anonymous read only accepts https. A redirect down to http is refused,
 * even though it stays on the same site.
 */
add_task(async function test_headless_extraction_anonymous_http_downgrade() {
  // HTTPS-First would upgrade the http destination and hide the downgrade.
  await SpecialPowers.pushPrefEnv({
    set: [["dom.security.https_first", false]],
  });

  const inTheClear = servePage(Site.insecureWww).html`<p>The article.</p>`;

  await Assert.rejects(
    readPage(servePage().redirectsTo(inTheClear), {
      deadlineAt: inTheClear,
      anonymousFetch: true,
      callback: () =>
        ok(false, "The callback must not run for a page downgraded to http."),
    }),
    error => error.name === "BlockedError",
    "The anonymous fetch refuses the http page."
  );

  await SpecialPowers.popPrefEnv();
});

add_task(async function test_headless_extraction_settle_delay() {
  const { PageExtractorParent } = ChromeUtils.importESModule(
    "resource://gre/actors/PageExtractorParent.sys.mjs"
  );
  const SETTLE_DELAY_MS = 150;
  const NEVER_MS = 60 * 60 * 1000;
  const { html } = MLTestUtils.serveHTML();
  // Each server answers a single request, so every load gets its own page.
  const readLatePage = async (lateContentMs, settleDelayMs) => {
    const { url, cleanup } = html`
      <div id="price">Getting prices</div>
      <script>
        setTimeout(() => {
          document.getElementById("price").textContent = "The price is $299";
        }, ${lateContentMs});
      </script>
    `;
    try {
      return await PageExtractorParent.getHeadlessExtractor({
        urlString: url,
        settleDelayMs,
        callback: async pageExtractor => pageExtractor.getText(),
      });
    } finally {
      await cleanup();
    }
  };

  is(
    (await readLatePage(NEVER_MS, 0)).text,
    "Getting prices",
    "Without a settle delay the page is read before its late content lands."
  );

  is(
    (await readLatePage(SETTLE_DELAY_MS, SETTLE_DELAY_MS)).text,
    "The price is $299",
    "With a settle delay the late content is read."
  );
});

add_task(
  async function test_headless_extraction_settle_delay_extends_timeout() {
    const { PageExtractorParent } = ChromeUtils.importESModule(
      "resource://gre/actors/PageExtractorParent.sys.mjs"
    );
    const HEADLESS_TIMEOUT_MS = 100;
    const SETTLE_DELAY_MS = 400;

    await SpecialPowers.pushPrefEnv({
      set: [
        ["browser.ml.pageExtractor.headlessTimeoutMs", HEADLESS_TIMEOUT_MS],
      ],
    });
    const { url, cleanup } = MLTestUtils.serveStalledPage();

    try {
      const start = ChromeUtils.now();
      await Assert.rejects(
        PageExtractorParent.getHeadlessExtractor({
          urlString: url,
          settleDelayMs: SETTLE_DELAY_MS,
          callback: () =>
            ok(
              false,
              "The callback must not run for a page that never loaded."
            ),
        }),
        error => error.name === "TimeoutError",
        "The stalled page still times out."
      );
      Assert.greater(
        ChromeUtils.now() - start,
        SETTLE_DELAY_MS,
        "The timeout was extended by the settle delay."
      );
    } finally {
      await cleanup();
      await SpecialPowers.popPrefEnv();
    }
  }
);

/**
 * Aborting tears down a headless load instead of waiting out a long settle
 * delay. The delay far exceeds the test timeout, so a missed abort fails.
 */
add_task(async function test_headless_extraction_settle_delay_abort() {
  const { PageExtractorParent } = ChromeUtils.importESModule(
    "resource://gre/actors/PageExtractorParent.sys.mjs"
  );
  const SETTLE_DELAY_MS = 60 * 60 * 1000;
  const { html } = MLTestUtils.serveHTML();
  const { url, cleanup } = html`<div>A page that never settles</div>`;
  const controller = new AbortController();

  const responded = TestUtils.topicObserved(
    "http-on-examine-response",
    subject => subject.QueryInterface(Ci.nsIChannel).URI.spec == url
  );
  const extraction = PageExtractorParent.getHeadlessExtractor({
    urlString: url,
    settleDelayMs: SETTLE_DELAY_MS,
    signal: controller.signal,
    callback: async pageExtractor => pageExtractor.getText(),
  });

  try {
    await responded;
    controller.abort();
    await Assert.rejects(
      extraction,
      error => error.name == "AbortError",
      "The extraction rejects with an AbortError once the signal aborts."
    );
  } finally {
    await cleanup();
  }
});

/**
 * Test page extraction on a restricted page.
 */
add_task(async function test_headless_extraction_about_blank() {
  const { PageExtractorParent } = ChromeUtils.importESModule(
    "resource://gre/actors/PageExtractorParent.sys.mjs"
  );

  await Assert.rejects(
    PageExtractorParent.getHeadlessExtractor({
      urlString: "about:blank",
      callback: () => {},
    }),
    /Only http: and https: URLs are supported/,
    "PageExtractor fails on about: pages."
  );
});

/**
 * Test page extraction on a file URL.
 */
add_task(async function test_headless_extraction_about_blank() {
  const { PageExtractorParent } = ChromeUtils.importESModule(
    "resource://gre/actors/PageExtractorParent.sys.mjs"
  );

  await Assert.rejects(
    PageExtractorParent.getHeadlessExtractor({
      urlString: "file:///NeverGonnaGiveYouUp.mp4",
      callback: () => {},
    }),
    /Only http: and https: URLs are supported/,
    "PageExtractor fails on file: URLs."
  );
});
