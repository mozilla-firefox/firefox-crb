/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Reads loadQuotaDurationMs from nsIQuotaManagerServiceInternal and reports
// it via custom_data. Runs against a conditioned profile built by the
// storage_initialization scenario, and fails rather than report a sample
// when the profile is not the one that scenario built: the `conditioned`
// record only the scenario writes must be readable, and the quota manager
// must know exactly the origins the customization asked for
// (`--browsertime.expectedOrigins`, set by the support script, as is the
// `--browsertime.storageApi` the record is read with).

/* global require, module */

const { logTest } = require("./utils/profiling");

// Resolves with the value of the record the scenario wrote, or 0.
function verifyStorageScript(storageApi) {
  if (storageApi === "idb") {
    return `
      const notifyDone = arguments[arguments.length - 1];
      const request = indexedDB.open('now', 1);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('now', 'readonly');
        const store = tx.objectStore('now');
        const get = store.get('conditioned');
        get.onsuccess = () => {
          db.close();
          notifyDone(Number(get.result?.value));
        };
        get.onerror = () => notifyDone(0);
      };
      request.onerror = () => notifyDone(0);
    `;
  }
  if (storageApi === "cache") {
    return `
      const notifyDone = arguments[arguments.length - 1];
      caches.open('now').then(cache =>
        cache.match('/conditioned').then(resp =>
          resp ? resp.text().then(t => notifyDone(Number(t))) : notifyDone(0)
        )
      ).catch(() => notifyDone(0));
    `;
  }
  if (storageApi === "fs") {
    return `
      const notifyDone = arguments[arguments.length - 1];
      navigator.storage.getDirectory()
        .then(root => root.getFileHandle('conditioned'))
        .then(handle => handle.getFile())
        .then(file => file.text())
        .then(text => notifyDone(Number(text)))
        .catch(() => notifyDone(0));
    `;
  }
  if (storageApi !== "ls") {
    throw new Error(`Unknown browsertime.storageApi ${storageApi}`);
  }
  return `
    const notifyDone = arguments[arguments.length - 1];
    const radix = 10;
    const value = parseInt(localStorage.getItem('conditioned'), radix);
    notifyDone(value);
  `;
}

module.exports = logTest(
  "Storage initialization test",
  async function (context, commands) {
    const url = context.options.browsertime.url;
    const storageApi = context.options.browsertime.storageApi;
    const expectedOrigins = Number(context.options.browsertime.expectedOrigins);
    if (!Number.isInteger(expectedOrigins) || expectedOrigins < 1) {
      throw new Error(
        "browsertime.expectedOrigins must be the origin count of the " +
          `conditioned profile, got ${context.options.browsertime.expectedOrigins}`
      );
    }

    context.log.info("Starting a storage initialization test");
    context.log.info("URL: " + url + ", storageApi: " + storageApi);

    await commands.measure.start();
    await commands.navigate(url);
    await commands.measure.stop();

    const storageUsableAt = await context.selenium.driver.executeAsyncScript(
      verifyStorageScript(storageApi)
    );

    if (!storageUsableAt) {
      throw new Error(
        `No conditioned ${storageApi} record at ${url}: the profile is not ` +
          "the one the storage_initialization scenario built"
      );
    }
    context.log.info("Storage verification: OK");

    const loadQuotaMs = await commands.js.runPrivileged(`
      const qms = Cc["@mozilla.org/dom/quota-manager-service;1"]
        .getService(Ci.nsIQuotaManagerServiceInternal);
      return qms.loadQuotaDurationMs;
    `);

    context.log.info("LoadQuota: " + loadQuotaMs + " ms");

    const originCount = await commands.js.runPrivilegedAsync(`
      const done = arguments[arguments.length - 1];
      const qms = Cc["@mozilla.org/dom/quota-manager-service;1"]
        .getService(Ci.nsIQuotaManagerService);
      const request = qms.listOrigins();
      request.callback = () =>
        done(request.resultCode === 0 ? request.result.length : -1);
    `);
    context.log.info("Origins known to the quota manager: " + originCount);
    if (originCount !== expectedOrigins) {
      throw new Error(
        `The quota manager knows ${originCount} origins, the customization ` +
          `asked for ${expectedOrigins}`
      );
    }

    await commands.measure.addObject({
      custom_data: { loadQuotaMs },
    });

    context.log.info("Storage initialization test ended");

    return true;
  }
);
