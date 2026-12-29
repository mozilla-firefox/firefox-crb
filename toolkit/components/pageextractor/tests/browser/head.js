/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

const BLANK_PAGE =
  "data:text/html;charset=utf-8,<!DOCTYPE html><title>Blank</title>Blank page";

// The test directory as a path, e.g. "/browser/toolkit/.../tests/browser/", so
// the support files can be requested from any of the mochitest server's hosts
// by prepending an origin such as https://example.com.
const TEST_DIR = getRootDirectory(gTestPath).replace(
  "chrome://mochitests/content",
  ""
);

/** @type {import("../../../ml/tests/MLTestUtils.sys.mjs")} */
const { MLTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/MLTestUtils.sys.mjs"
);

/** The hosts the mochitest server answers for, named by their role in a test. */
const Site = {
  requested: "https://example.com",
  www: "https://www.example.com",
  subdomain: "https://test1.example.com",
  // eslint-disable-next-line sdl/no-insecure-url
  insecure: "http://example.com",
  // eslint-disable-next-line sdl/no-insecure-url
  insecureWww: "http://www.example.com",
  offSite: "https://w3c-test.org",
  sameNameOtherDomain: "https://example.org",
  /** An intranet host has no public suffix to compare. */
  // eslint-disable-next-line sdl/no-insecure-url
  intranet: "http://httpsfirst.local",
  // eslint-disable-next-line sdl/no-insecure-url
  intranetNameOnPublicDomain: "http://httpsfirst.com",
};

/**
 * Records the first request and response for each page from `servePage()`, so a
 * test can ask about a load that has already happened.
 */
const loadLog = {
  /**
   * @type {Map<string, {
   *   requested: PromiseWithResolvers<BrowsingContext>,
   *   responded: PromiseWithResolvers<BrowsingContext>,
   * }>}
   */
  loads: new Map(),

  /** @param {string} url */
  watch(url) {
    return this.loads.getOrInsertComputed(url, () => ({
      requested: Promise.withResolvers(),
      responded: Promise.withResolvers(),
    }));
  },

  observe(subject, topic) {
    const channel = subject.QueryInterface(Ci.nsIChannel);
    const load = this.loads.get(channel.URI.spec);
    if (!load) {
      return;
    }
    const { targetBrowsingContext } = channel.loadInfo;
    if (topic === "http-on-modify-request") {
      load.requested.resolve(targetBrowsingContext);
    } else {
      load.responded.resolve(targetBrowsingContext);
    }
  },
};
Services.obs.addObserver(loadLog, "http-on-modify-request");
Services.obs.addObserver(loadLog, "http-on-examine-response");

/** @type {Set<TestPage>} */
const heldPages = new Set();

registerCleanupFunction(async () => {
  Services.obs.removeObserver(loadLog, "http-on-modify-request");
  Services.obs.removeObserver(loadLog, "http-on-examine-response");
  loadLog.loads.clear();
  for (const page of heldPages) {
    await page.release();
  }
});

/**
 * A page described by what it does, built with `servePage()`. It can be read,
 * or be the destination of another page. Each call returns a new page.
 */
class TestPage {
  #site;
  #params;

  /**
   * @param {string} site - One of `Site`.
   * @param {URLSearchParams} params - Read by page.sjs.
   */
  constructor(site, params) {
    this.#site = site;
    this.#params = params;
  }

  /**
   * @param {Record<string, string | number>} params
   * @returns {TestPage}
   */
  #with(params) {
    return new TestPage(
      this.#site,
      new URLSearchParams({ ...Object.fromEntries(this.#params), ...params })
    );
  }

  /**
   * The page's markup, as a tagged template so that editors highlight it.
   *
   * @param {TemplateStringsArray} strings
   * @param {...any} values
   */
  html(strings, ...values) {
    return this.#with({ body: String.raw({ raw: strings }, ...values) });
  }

  /** Answers 204, so a navigation here leaves the page that started it. */
  answersNoContent() {
    return this.#with({ status: 204 });
  }

  /** Answers with a file to save rather than a page to show. */
  servesDownload() {
    return this.#with({ download: "installer.bin" });
  }

  /**
   * Answers with an HTTP redirect.
   *
   * @param {TestPage} page
   */
  redirectsTo(page) {
    return this.#with({ status: 302, location: page.url });
  }

  /**
   * Sends the browser to another page once this one is served.
   *
   * @param {TestPage} page
   * @param {object} [options]
   * @param {"meta refresh" | "location.replace" | "location.assign"
   *   | "location.href"} [options.via]
   * @param {"parse" | "DOMContentLoaded" | "load"} [options.when] - Ignored by
   *   a meta refresh, which runs once the page has loaded.
   */
  navigatesTo(page, { via = "location.href", when = "parse" } = {}) {
    return this.#with({ navigate: page.url, via, when });
  }

  /**
   * Rewrites its own address without loading a page, as single-page apps do.
   *
   * @param {object} options
   * @param {"history.pushState" | "history.replaceState"
   *   | "location.hash"} options.via
   * @param {string} options.to
   */
  rewritesAddress({ via, to }) {
    return this.#with({ navigate: to, via });
  }

  /**
   * Declares a refresh in a `<meta http-equiv="refresh">`.
   *
   * @param {string} content
   */
  refreshMeta(content) {
    return this.#with({ "refresh-meta": content });
  }

  /**
   * Declares a refresh in a `Refresh` response header.
   *
   * @param {string} content
   */
  refreshHeader(content) {
    return this.#with({ "refresh-header": content });
  }

  /** Holds the answer until `release()`, to act while the load is going. */
  heldUntilReleased() {
    return this.#with({ hold: "true" });
  }

  async release() {
    heldPages.delete(this);
    const id = this.#params.get("id");
    await fetch(`${Site.requested}${TEST_DIR}page.sjs?release=${id}`);
  }

  get url() {
    if (this.#params.has("hold")) {
      heldPages.add(this);
    }
    const url = `${this.#site}${TEST_DIR}page.sjs?${this.#params}`;
    loadLog.watch(url);
    return url;
  }

  /** @returns {Promise<BrowsingContext>} The context that requested the page. */
  get requested() {
    return loadLog.watch(this.url).requested.promise;
  }

  /**
   * @returns {Promise<BrowsingContext>} Resolves once the navigation to this
   *   page has ended, whether or not it replaced the page that started it.
   */
  get loadEnded() {
    return loadLog
      .watch(this.url)
      .responded.promise.then(async browsingContext => {
        await TestUtils.waitForCondition(
          () => !browsingContext.webProgress.isLoadingDocument,
          "Waiting for the navigation to end."
        );
        return browsingContext;
      });
  }

  /**
   * Whether the page that started this load got ready while it was still held.
   * Queued behind that page's own idle callback and frames, so it settles once
   * the page is ready. False when a read that did not wait closed the page.
   *
   * @returns {Promise<boolean>}
   */
  async readyWhileHeld() {
    return SpecialPowers.spawn(await this.requested, [], async () => {
      await new Promise(resolve => content.requestIdleCallback(resolve));
      await new Promise(resolve =>
        content.requestAnimationFrame(() =>
          content.requestAnimationFrame(resolve)
        )
      );
      return docShell.QueryInterface(Ci.nsIWebProgress).isLoadingDocument;
    }).catch(error => {
      if (error.name !== "AbortError") {
        throw error;
      }
      return false;
    });
  }
}

/**
 * Serves a page from the mochitest server. Chain the calls on `TestPage` to say
 * what the page does.
 *
 * @param {string} [site] - One of `Site`.
 * @returns {TestPage}
 */
function servePage(site = Site.requested) {
  // The server keeps the state of held pages across test files.
  return new TestPage(site, new URLSearchParams({ id: crypto.randomUUID() }));
}

/**
 * Reads a page in a headless browser.
 *
 * @param {TestPage | string} page
 * @param {object} options - Passed on to `getHeadlessExtractor`.
 * @param {TestPage | string} [options.deadlineAt] - Expire the read's deadline
 *   once the load reaches this page, rather than waiting it out.
 * @returns {Promise<any>}
 */
async function readPage(page, { deadlineAt, ...options }) {
  const { PageExtractorParent } = ChromeUtils.importESModule(
    "resource://gre/actors/PageExtractorParent.sys.mjs"
  );
  const reached =
    deadlineAt &&
    TestUtils.topicObserved(
      "page-extractor-headless-location",
      (_subject, data) => data === (deadlineAt.url ?? deadlineAt)
    );
  const read = PageExtractorParent.getHeadlessExtractor({
    urlString: page.url ?? page,
    ...options,
  });
  if (deadlineAt) {
    await Promise.race([reached, read]);
    PageExtractorParent.expireHeadlessLoadsForTesting();
  }
  return read;
}

/**
 * Click the reader-mode button if the reader-mode button is available.
 * Fails if the reader-mode button is hidden.
 */
async function toggleReaderMode() {
  const readerButton = document.getElementById("reader-mode-button");
  await BrowserTestUtils.waitForMutationCondition(
    readerButton,
    { attributes: true, attributeFilter: ["hidden"] },
    () => readerButton.hidden === false
  );

  readerButton.getAttribute("readeractive")
    ? info("Exiting reader mode")
    : info("Entering reader mode");

  const readyPromise = readerButton.getAttribute("readeractive")
    ? BrowserTestUtils.waitForMutationCondition(
        readerButton,
        { attributes: true, attributeFilter: ["readeractive"] },
        () => !readerButton.getAttribute("readeractive")
      )
    : BrowserTestUtils.waitForContentEvent(
        gBrowser.selectedBrowser,
        "AboutReaderContentReady"
      );

  click(readerButton, "Clicking the reader-mode button");
  await readyPromise;
}

function click(button, message) {
  info(message);
  if (button.hidden) {
    throw new Error("The button was hidden when trying to click it.");
  }
  button.click();
}

/**
 * @param {string} file
 */
async function openSupportFile(file) {
  // Support files can be served up from example.com
  const url_prefix = "https://example.com/browser/";
  const path_prefix = "toolkit/components/pageextractor/tests/browser/";
  const url = url_prefix + path_prefix + file;

  // Start the tab at a blank page.
  const tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    BLANK_PAGE,
    true // waitForLoad
  );

  BrowserTestUtils.startLoadingURIString(tab.linkedBrowser, url);
  await BrowserTestUtils.browserLoaded(
    tab.linkedBrowser,
    /* includeSubFrames */ false,
    url
  );

  async function cleanup() {
    if (url.endsWith(".pdf")) {
      // Wait for the PDFViewerApplication to be closed before removing the
      // tab to avoid spurious errors and potential intermittents.
      await SpecialPowers.spawn(tab.linkedBrowser, [], async () => {
        const viewer = content.wrappedJSObject.PDFViewerApplication;
        await viewer.testingClose();
      });
    }
    BrowserTestUtils.removeTab(tab);
  }

  return {
    cleanup,
    /**
     * @returns {PageExtractorParent}
     */
    getPageExtractor() {
      return tab.linkedBrowser.browsingContext.currentWindowGlobal.getActor(
        "PageExtractor"
      );
    },
  };
}
