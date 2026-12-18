/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const originalAvailableLocales = Services.locale.availableLocales;
const originalRequestedLocales = Services.locale.requestedLocales;

registerCleanupFunction(() => {
  Services.locale.availableLocales = originalAvailableLocales;
  Services.locale.requestedLocales = originalRequestedLocales;
});

async function getContentLanguages(browser) {
  return SpecialPowers.spawn(browser, [], () => [
    ...content.navigator.languages,
  ]);
}

add_task(async function test_app_locale_change_reaches_content() {
  Services.locale.availableLocales = ["en-US", "fr"];
  Services.locale.requestedLocales = ["en-US"];
  await SpecialPowers.pushPrefEnv({
    clear: [["intl.accept_languages"]],
  });

  await BrowserTestUtils.withNewTab("about:blank", async browser => {
    const before = await getContentLanguages(browser);
    Assert.deepEqual(before, Services.locale.acceptLanguages);

    // Window listeners and workers both need to see the change.
    await SpecialPowers.spawn(browser, [], () => {
      content.languageChanges = 0;
      content.addEventListener("languagechange", () => {
        content.languageChanges++;
      });
      content.worker = new content.Worker(
        "data:text/javascript,onmessage=()=>postMessage([...navigator.languages])"
      );
    });

    Services.locale.requestedLocales = ["fr"];
    await TestUtils.waitForCondition(async () => {
      const count = await SpecialPowers.spawn(
        browser,
        [],
        () => content.languageChanges
      );
      return count > 0;
    }, "languagechange is dispatched in the content process");

    const after = await getContentLanguages(browser);
    Assert.deepEqual(
      after,
      Services.locale.acceptLanguages,
      "navigator.languages follows the new app locale"
    );
    Assert.notDeepEqual(after, before, "The languages changed");

    const workerLanguages = await SpecialPowers.spawn(browser, [], () => {
      return new Promise(resolve => {
        content.worker.onmessage = e => resolve(e.data);
        content.worker.postMessage(null);
      });
    });
    Assert.deepEqual(
      workerLanguages,
      after,
      "Worker navigator.languages follows the new app locale"
    );
  });
});
