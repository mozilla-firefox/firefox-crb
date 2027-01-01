/**
 * Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

/**
 * This test is mainly to verify that normally the oldest origin will be
 * evicted if the global limit is reached, but if the oldest origin is
 * persisted or is an extension or ai: origin, then it won't be evicted.
 */

loadScript("dom/quota/test/xpcshell/common/utils.js");

async function testSteps() {
  // The group limit is calculated as 20% of the global limit and the minimum
  // value of the group limit is 10 MB.

  const groupLimitKB = 10 * 1024;
  const globalLimitKB = groupLimitKB * 5;

  setGlobalLimit(globalLimitKB);

  let request = clear();
  await requestFinished(request);

  const nonEvictableOrigins = [
    // Just a fake moz-extension origin to mock an extension origin.
    "moz-extension://20445ca5-75f9-420e-a1d4-9cccccb5e891",
    "ai://cookie-recipes",
  ];

  for (const nonEvictableOrigin of nonEvictableOrigins) {
    for (let persistOldestOrigin of [false, true]) {
      info(
        "Testing " +
          (persistOldestOrigin ? "with" : "without") +
          " persisting the oldest origin"
      );

      info(
        `Step 0: Filling ${nonEvictableOrigin} as the oldest origin with non-persisted data`
      );

      await fillOrigin(getPrincipal(nonEvictableOrigin), groupLimitKB * 1024);
      const nonEvictableFile = await getOriginDirectory(
        getPrincipal(nonEvictableOrigin)
      );

      info(
        "Step 1: Filling five separate web origins to reach the global limit " +
          "and trigger eviction"
      );

      // Each directory is looked up before its origin can be evicted, an
      // evicted origin isn't guaranteed to get the same directory again.
      let files = [];
      for (let index = 1; index <= 5; index++) {
        let spec = "http://example" + index + ".com";
        if (index == 1 && persistOldestOrigin) {
          request = persist(getPrincipal(spec));
          await requestFinished(request);
        }
        await fillOrigin(getPrincipal(spec), groupLimitKB * 1024);
        files[index] = await getOriginDirectory(getPrincipal(spec));
      }

      info("Step 2: Verifying origin directories");

      for (let index = 1; index <= 5; index++) {
        let file = files[index];
        let path = file.path;
        if (index == (persistOldestOrigin ? 2 : 1)) {
          ok(!file.exists(), "The origin directory " + path + " doesn't exist");

          let spec = "http://example" + index + ".com";
          request = initTemporaryOrigin("default", getPrincipal(spec));
          await requestFinished(request);

          file = await getOriginDirectory(getPrincipal(spec));
          path = file.path;
          ok(file.exists(), "The origin directory " + path + " does exist");
        } else {
          ok(file.exists(), "The origin directory " + path + " does exist");
        }
      }

      // Verify that the non-evictable storage data has not been evicted (even if
      // it wasn't marked as persisted and it was the less recently used origin).
      ok(
        nonEvictableFile.exists(),
        "The origin directory " + nonEvictableFile.path + " does exist"
      );

      request = clear();
      await requestFinished(request);
    }
  }

  resetGlobalLimit();

  request = reset();
  await requestFinished(request);
}
