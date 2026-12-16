/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { _ExperimentFeature: ExperimentFeature, ExperimentAPI } =
  ChromeUtils.importESModule("resource://nimbus/ExperimentAPI.sys.mjs");
const { NimbusTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/NimbusTestUtils.sys.mjs"
);
const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

NimbusTestUtils.init(this);

/**
 * Return a promise that resolves with Nimbus enrollments are updated successfully.
 *
 * @example
 * await Promise.all([
 *     promiseUpdateSuccessful(),
 *     updateRemoteSettingsCollections({ experiments, emit: true })
 * ]);
 *
 * @returns {Promise<void>}
 */
function promiseUpdateSuccessful() {
  return TestUtils.topicObserved("nimbus:enrollments-updated");
}

/**
 * Update the databases for the Nimbus RemoteSettings clients.
 *
 * @param {object} options
 *
 * @param {object[]|undefined} options.experiments
 * The recipes to insert into the experiments collection.
 *
 * If `undefined`, the collection will be left unchanged.
 *
 * @param {object[]|undefined} options.secureExperiments
 * The recipes to insert into the secure experiments collection.
 *
 * If `undefined`, the collection will be left unchanged.
 *
 * @param {boolean} options.emit
 * If true, sync events will be emitted for each updated collection.
 *
 * @param {boolean} options.wait
 * If true, the completion of the update will be awaited.
 *
 * Requires `emit` to be true.
 *
 * @returns {Promise<void>}
 */
async function updateRemoteSettingsCollections({
  experiments,
  secureExperiments,
  emit = false,
  wait = false,
} = {}) {
  if (wait) {
    if (!emit) {
      throw new Error("wait requires emit");
    }

    if (!ExperimentAPI._rsLoader.updateOnSyncEnabled) {
      throw new Error(
        "Promise will never resolve: RS sync does not trigger update"
      );
    }
  }

  if (typeof experiments !== "undefined") {
    await ExperimentAPI._rsLoader.remoteSettingsClients.experiments.db.importChanges(
      {},
      Date.now(),
      experiments,
      { clear: true }
    );

    if (emit) {
      const promise =
        ExperimentAPI._rsLoader.remoteSettingsClients.experiments.emit("sync");
      if (wait) {
        await promise;
      }
    }
  }

  if (typeof secureExperiments !== "undefined") {
    await ExperimentAPI._rsLoader.remoteSettingsClients.secureExperiments.db.importChanges(
      {},
      Date.now(),
      secureExperiments,
      { clear: true }
    );

    if (emit) {
      const promise =
        ExperimentAPI._rsLoader.remoteSettingsClients.secureExperiments.emit(
          "sync"
        );
      if (wait) {
        await promise;
      }
    }
  }
}

/**
 * Reset the contents of the Nimbus Remote Settings collections.
 *
 * @returns {Promise<void>}
 */
function resetRemoteSettingsCollections() {
  return updateRemoteSettingsCollections({
    experiments: [],
    secureExperiments: [],
  });
}

add_setup(async function () {
  // ExperimentAPI initialization should have already been started by BrowserGlue.
  Assert.ok(!(await ExperimentAPI.init()), "ExperimentAPI initialized");

  await resetRemoteSettingsCollections();

  const sandbox = sinon.createSandbox();

  /* We stub the functions that operate with enrollments and remote rollouts
   * so that any access to store something is implicitly validated against
   * the schema and no records have missing (or extra) properties while in tests
   */

  const origAddExperiment = ExperimentAPI.manager.store.addEnrollment.bind(
    ExperimentAPI.manager.store
  );
  sandbox
    .stub(ExperimentAPI.manager.store, "addEnrollment")
    .callsFake((enrollment, recipe) => {
      NimbusTestUtils.validateEnrollment(enrollment);
      return origAddExperiment(enrollment, recipe);
    });

  registerCleanupFunction(NimbusTestUtils.disableSignatureVerification());

  // Ensure the inner callback runs after all other registered cleanup
  // functions. This lets tests use registerCleanupFunction to clean up any
  // stray enrollments.
  registerCleanupFunction(() => {
    registerCleanupFunction(async () => {
      await NimbusTestUtils.assert.storeIsEmpty();
      await resetRemoteSettingsCollections();
      sandbox.restore();
    });
  });
});

/**
 * Wait for a message from a child process.
 *
 * @param {string} msg
 * The message to wait for.
 *
 * @returns {Promise<void>}
 * A promise that resolves when the message is received for the first time.
 */
function waitForChildMessage(msg) {
  return new Promise(resolve => {
    const listener = () => {
      resolve();
      info(`parent received ${msg}`);
      Services.ppmm.removeMessageListener(msg, listener);
    };

    info(`parent waiting for ${msg}`);
    Services.ppmm.addMessageListener(msg, listener);
  });
}

/**
 * Set up a listener for a SharedData update in the process corresponding to the
 * specified browser.
 *
 * You must await the promise returned by this function *before* triggering a
 * SharedData flush.
 *
 * After triggering the flush, you must await the promise inside the returned
 * object.
 *
 * Example:
 *
 * ```js
 * const childUpdated = await childSharedDataChanged(browser);
 * // Do something to modify SharedData
 * Services.ppmm.sharedData.flush();
 * await childUpdated.promise;
 * ```
 *
 * @returns {Promise<object>}
 * A promise that resolves to an object containing a promise. The outer promise
 * resolves when the event handler has been registered in the child. The inner
 * promise resolves when the event has fired in the child.
 */
async function childSharedDataChanged(browser) {
  const MESSAGE = "nimbus-browser-test:shared-data-changed";

  const promise = waitForChildMessage(MESSAGE);
  await SpecialPowers.spawn(browser, [MESSAGE], async message => {
    Services.cpmm.sharedData.addEventListener(
      "change",
      async () => {
        await Services.cpmm.sendAsyncMessage(message);
      },
      { once: true }
    );
  });

  // We can't return promise here because JavaScript will collapse it and
  // awaiting this function will await *that* promise, which we don't want to
  // do.
  return { promise };
}
