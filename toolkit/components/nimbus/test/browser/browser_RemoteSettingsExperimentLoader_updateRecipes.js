/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const ENABLE_UPDATE_ON_SYNC_RECIPE =
  NimbusTestUtils.factories.recipe.withFeatureConfig(
    "enable-update-on-sync",
    {
      featureId: "nimbusExperimentLoader",
      value: {
        updateOnSync: true,
      },
    },
    { isRollout: true }
  );

add_setup(async function setup() {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["datareporting.healthreport.uploadEnabled", true],
      ["app.shield.optoutstudies.enabled", true],
    ],
  });

  registerCleanupFunction(async function () {
    await SpecialPowers.popPrefEnv();
  });
});

add_task(async function testUpdateOnSync() {
  const sandbox = sinon.createSandbox();
  const { manager, _rsLoader: loader } = ExperimentAPI;

  sandbox.spy(loader, "updateRecipes");

  Assert.ok(!loader.updateOnSyncEnabled, "update-on-sync disabled by default");

  await updateRemoteSettingsCollections({
    experiments: [],
    secureExperiments: [],
    emit: true,
  });

  Assert.ok(
    loader.updateRecipes.notCalled,
    "updateRecipes does not trigger on sync by default"
  );

  await updateRemoteSettingsCollections({
    experiments: [ENABLE_UPDATE_ON_SYNC_RECIPE],
  });
  Assert.ok(
    !loader.updateOnSyncEnabled,
    "update-on-sync disabled until updateRecipes is called"
  );

  await loader.updateRecipes("test");
  Assert.ok(loader.updateRecipes.calledOnceWithExactly("test"));
  Assert.ok(loader.updateOnSyncEnabled, "update-on-sync enabled");

  loader.updateRecipes.resetHistory();

  const experiment = NimbusTestUtils.factories.recipe.withFeatureConfig(
    "experiment",
    { featureId: "no-feature-firefox-desktop" }
  );

  await updateRemoteSettingsCollections({
    experiments: [ENABLE_UPDATE_ON_SYNC_RECIPE, experiment],
    emit: true,
    wait: true,
  });

  Assert.ok(
    loader.updateRecipes.calledOnceWithExactly("sync:experiments"),
    "updateRecipes triggered via sync"
  );
  Assert.ok(
    manager.store.get(experiment.slug)?.active,
    "Enrollment exists and is active"
  );

  loader.updateRecipes.resetHistory();

  await updateRemoteSettingsCollections({
    experiments: [ENABLE_UPDATE_ON_SYNC_RECIPE],
    emit: true,
    wait: true,
  });

  Assert.ok(
    loader.updateRecipes.calledOnceWithExactly("sync:experiments"),
    "updateRecipes triggered via sync"
  );
  Assert.ok(
    !manager.store.get(experiment.slug).active,
    "Enrollment no longer active"
  );

  loader.updateRecipes.resetHistory();

  const rollout = NimbusTestUtils.factories.recipe.withFeatureConfig(
    "rollout",
    { featureId: "no-feature-firefox-desktop" },
    { isRollout: true }
  );
  const secureRollout = NimbusTestUtils.factories.recipe.withFeatureConfig(
    "secureRollout",
    { featureId: "prefFlips", value: { prefs: {} } },
    { isRollout: true }
  );

  const observer = {
    count: 0,
    observe() {
      this.count++;
    },
    QueryInterface: ChromeUtils.generateQI(["nsIObserver"]),
  };

  const blocker = Promise.withResolvers();
  loader.withUpdateLock(() => blocker.promise);

  Services.obs.addObserver(observer, "nimbus:enrollments-updated");

  await updateRemoteSettingsCollections({
    experiments: [ENABLE_UPDATE_ON_SYNC_RECIPE, rollout],
    secureExperiments: [secureRollout],
    emit: true,
  });

  Assert.equal(
    loader.updateRecipes.callCount,
    2,
    "updateRecipes triggered twice"
  );
  Assert.deepEqual(loader.updateRecipes.args, [
    ["sync:experiments"],
    ["sync:secureExperiments"],
  ]);
  Assert.equal(observer.count, 0, "updates are queued while the lock is held");
  blocker.resolve();

  await TestUtils.waitForCondition(
    () => observer.count == 2,
    "update notification should fire twice"
  );

  Assert.ok(
    manager.store.get(rollout.slug)?.active,
    "rollout enrollment exists and is active"
  );
  Assert.ok(
    manager.store.get(secureRollout.slug)?.active,
    "secure rollout enrollment exists and is active"
  );

  loader.updateRecipes.resetHistory();

  // updateRemoteSettingsCollections will update experiments first if both are
  // provided. Since our enrollment that enables update-on-sync comes from that
  // collection we have to empty it last in order for both events to trigger
  // updates.
  await updateRemoteSettingsCollections({
    secureExperiments: [],
    emit: true,
    wait: true,
  });
  await updateRemoteSettingsCollections({
    experiments: [],
    emit: true,
    wait: true,
  });

  Services.obs.removeObserver(observer, "nimbus:enrollments-updated");

  Assert.equal(observer.count, 4, "two additional update notifications fired");

  Assert.ok(!loader.updateOnSyncEnabled, "update-on-sync disabled again");

  sandbox.restore();
});

add_task(async function testUpdateOnSyncAtFirstStartup() {
  info(
    "Test that update-on-sync will not be enabled during first startup until the first update completes"
  );
  ExperimentAPI._resetForTests();

  const sandbox = sinon.createSandbox();
  const { manager, _rsLoader: loader } = ExperimentAPI;

  sandbox.spy(loader, "updateRecipes");

  // Block updateRecipes immediately after #updateImpl() resolves but before the
  // finally block executes.
  const blocker = Promise.withResolvers();
  const updateImplFinished = Promise.withResolvers();
  sandbox.stub(loader, "withUpdateLock").callsFake(async (...args) => {
    const value = await loader.withUpdateLock.wrappedMethod.call(
      loader,
      ...args
    );
    updateImplFinished.resolve();
    await blocker.promise;
    return value;
  });

  Assert.ok(
    !loader.updateOnSyncEnabled,
    "update-on-sync disabled before Nimbus initialization"
  );

  await updateRemoteSettingsCollections({
    experiments: [ENABLE_UPDATE_ON_SYNC_RECIPE],
  });

  const initPromise = ExperimentAPI.init();
  await updateImplFinished.promise;

  // ExperimentAPI.init will be blocked after #updateImpl finishes.
  //
  // We will be enrolled in the rollout and update-on-sync will be primed to be
  // enabled, but will not have registered its update callbacks yet.
  //
  // A Remote Settings sync now should not trigger an additional update.

  Assert.ok(
    loader.updateRecipes.calledOnceWithExactly("enabled", { forceSync: false })
  );
  Assert.ok(
    manager.store.get(ENABLE_UPDATE_ON_SYNC_RECIPE.slug)?.active,
    "enable update-on-sync enrollment exists and is active"
  );
  Assert.ok(!loader.updateOnSyncEnabled, "update-on-sync is still disabled");
  Assert.ok(
    loader.shouldUpdateOnSync,
    "even though the feature value is enabled"
  );

  loader.updateRecipes.resetHistory();

  // Trigger a sync to validate that updateRecipes won't trigger in response.
  await updateRemoteSettingsCollections({
    experiments: [ENABLE_UPDATE_ON_SYNC_RECIPE],
    emit: true,
  });
  Assert.ok(loader.updateRecipes.notCalled, "update was not triggered by sync");

  // Finish Nimbus initialization.
  blocker.resolve();
  await initPromise;

  Assert.ok(loader.updateOnSyncEnabled, "update-on-sync enabled");

  const recipe = NimbusTestUtils.factories.recipe.withFeatureConfig("recipe", {
    featureId: "no-feature-firefox-desktop",
  });

  await updateRemoteSettingsCollections({
    experiments: [ENABLE_UPDATE_ON_SYNC_RECIPE, recipe],
    emit: true,
    wait: true,
  });

  Assert.ok(loader.updateRecipes.calledOnceWithExactly("sync:experiments"));
  Assert.ok(
    manager.store.get(recipe.slug)?.active,
    "enrollment exists and is active"
  );

  loader.updateRecipes.resetHistory();

  await updateRemoteSettingsCollections({
    experiments: [],
    emit: true,
    wait: true,
  });

  Assert.ok(loader.updateRecipes.calledOnceWithExactly("sync:experiments"));
  Assert.ok(
    !manager.store.get(ENABLE_UPDATE_ON_SYNC_RECIPE.slug).active,
    "enable update-on-sync enrollment no longer active"
  );
  Assert.ok(
    !manager.store.get(recipe.slug).active,
    "enrollment no longer active"
  );

  sandbox.restore();
});

add_task(async function testUpdateOnSyncPreviousEnrollment() {
  info(
    "Test that update-on-sync will not be enabled during subsequent startup until the first update completes"
  );
  ExperimentAPI._resetForTests();

  const sandbox = sinon.createSandbox();
  const { _rsLoader: loader } = ExperimentAPI;

  const blocker = Promise.withResolvers();
  const updateBlocked = Promise.withResolvers();

  // Prevent ExperimentAPI initialization from triggering updateRecipes.
  sandbox.stub(loader, "updateRecipes").callsFake(async (...args) => {
    updateBlocked.resolve();
    await blocker.promise;
    return loader.updateRecipes.wrappedMethod.call(loader, ...args);
  });

  await NimbusTestUtils.populateStore(store => {
    NimbusTestUtils.addEnrollmentForRecipe(ENABLE_UPDATE_ON_SYNC_RECIPE, {
      store,
    });
  });

  await updateRemoteSettingsCollections({
    experiments: [ENABLE_UPDATE_ON_SYNC_RECIPE],
  });

  Assert.ok(
    !loader.updateOnSyncEnabled,
    "update-on-sync not enabled before Nimbus initialization"
  );
  Assert.ok(
    !loader.shouldUpdateOnSync,
    "update-on-sync feature is not loaded yet"
  );

  const initPromise = ExperimentAPI.init();
  await updateBlocked.promise;

  // ExperimentAPI.init is now blocked right before the update occurs. At this
  // point, we should have restored our enable-on-sync enrollment and the
  // feature will be primed to be enabled once the update has completed.

  Assert.ok(
    !loader.updateOnSyncEnabled,
    "update-on-sync is not enabled before update completes"
  );
  Assert.ok(
    loader.shouldUpdateOnSync,
    "update-on-sync will be enabled when update completes"
  );

  blocker.resolve();
  await initPromise;

  // Initialization has completed and update-on-sync should be enabled.

  Assert.ok(
    loader.updateOnSyncEnabled,
    "update-on-sync enabled after first update"
  );

  await updateRemoteSettingsCollections({
    experiments: [],
    emit: true,
    wait: true,
  });

  Assert.ok(
    !loader.updateOnSyncEnabled,
    "update-on-sync disabled after unenrolling"
  );

  sandbox.restore();
});
