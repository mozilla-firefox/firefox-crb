/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

const { IntegrationTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/IntegrationTestUtils.sys.mjs"
);
const { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);
const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/PromiseTestUtils.sys.mjs"
);
const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

/**
 * An async operation with a configurable result and an observable input.
 */
class TestOperation {
  /** @type {string | null} */
  #lastInput = null;

  /**
   * The number of times the method has run.
   *
   * @type {number}
   */
  #callCount = 0;

  /** @type {string} */
  #value;

  /**
   * @param {string} [value="value"] - The result to return.
   */
  constructor(value = "value") {
    this.#value = value;
  }

  /**
   * The input from the most recent invocation.
   *
   * @returns {string | null}
   */
  get lastInput() {
    return this.#lastInput;
  }

  /**
   * The number of times the method has run.
   *
   * @returns {number}
   */
  get callCount() {
    return this.#callCount;
  }

  /**
   * Records the input and returns the result for this invocation.
   *
   * @param {string | null} [input=null] - The input to record.
   * @param {string} [result=this.#value] - The result to return.
   * @returns {Promise<string>}
   */
  async run(input = null, result = this.#value) {
    this.#lastInput = input;
    this.#callCount++;

    return result;
  }

  /**
   * Prepares the base class and reports the implementation and receiver.
   *
   * @returns {Promise<{ implementation: string, receiver: typeof TestOperation }>}
   */
  static async prepare() {
    return { implementation: "base static", receiver: this };
  }

  /**
   * Prepares a base operation and reports the implementation and receiver.
   *
   * @returns {Promise<{ implementation: string, receiver: TestOperation }>}
   */
  async prepare() {
    return { implementation: "base instance", receiver: this };
  }

  /**
   * Returns the class receiver, including when a subclass inherits the method.
   *
   * @returns {Promise<typeof TestOperation>}
   */
  static async getReceiver() {
    return this;
  }

  /**
   * Returns the receiver without requiring an initialized instance.
   *
   * @returns {Promise<TestOperation>}
   */
  async getReceiver() {
    return this;
  }
}

/**
 * An operation that inherits getReceiver(), overrides prepare(), and adds
 * finish() on both the class and its prototype.
 */
class DerivedTestOperation extends TestOperation {
  /**
   * Prepares the derived class, optionally delegating to the base method.
   *
   * @param {object} [options]
   * @param {boolean} [options.useBase=false] Whether to call the base method.
   * @returns {Promise<{ implementation: string, receiver: typeof TestOperation }>}
   */
  static async prepare({ useBase = false } = {}) {
    if (useBase) {
      return super.prepare();
    }

    return { implementation: "derived static", receiver: this };
  }

  /**
   * Prepares a derived operation, optionally delegating to the base method.
   *
   * @param {object} [options]
   * @param {boolean} [options.useBase=false] Whether to call the base method.
   * @returns {Promise<{ implementation: string, receiver: TestOperation }>}
   */
  async prepare({ useBase = false } = {}) {
    if (useBase) {
      return super.prepare();
    }

    return { implementation: "derived instance", receiver: this };
  }

  /**
   * Finishes preparation for the derived class.
   *
   * @returns {Promise<string>}
   */
  static async finish() {
    return "static finish";
  }

  /**
   * Finishes preparation for this derived operation.
   *
   * @returns {Promise<string>}
   */
  async finish() {
    return "instance finish";
  }
}

/**
 * This test case ensures that the test can trigger side effects while the
 * caller is still waiting for the result.
 */
add_task(async function test_run_captured_call_holds_result() {
  const operation = new TestOperation();
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const callerPromise = operation.run("target");
  let callerResumed = false;

  callerPromise.then(() => {
    callerResumed = true;
  });

  await runController.waitForCapture();
  Assert.equal(operation.lastInput, null, "The operation should be paused");
  const methodResultPromise = runController.runCapturedCall();

  await TestUtils.waitForTick();
  Assert.equal(operation.lastInput, "target", "The method should run");
  Assert.ok(!callerResumed, "The caller should still be waiting for release");

  const releasedPromise = runController.releaseToCaller();

  Assert.strictEqual(
    releasedPromise,
    callerPromise,
    "Release should return the same promise the caller received"
  );
  Assert.equal(
    await releasedPromise,
    "value",
    "Release should deliver the result"
  );
  Assert.ok(callerResumed, "The caller should have resumed before the test");
  Assert.equal(
    await methodResultPromise,
    "value",
    "The test can read the result later"
  );
});

/**
 * This test case ensures that waiting for the result before a call arrives
 * runs the captured call without delivering its result to the caller.
 */
add_task(async function test_run_captured_call_before_capture() {
  const operation = new TestOperation();
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  Assert.throws(
    () => runController.releaseToCaller(),
    /No captured call to run/,
    "Releasing before capture should throw"
  );

  const methodResultPromise = runController.runCapturedCall();
  const callerPromise = operation.run("target");
  let callerResumed = false;
  callerPromise.then(() => {
    callerResumed = true;
  });

  Assert.equal(
    await methodResultPromise,
    "value",
    "The test should receive the captured call's result"
  );
  Assert.equal(operation.lastInput, "target", "The method should run");

  await TestUtils.waitForTick();
  Assert.ok(!callerResumed, "The caller should still be waiting for release");

  runController.releaseToCaller();
  Assert.equal(
    await callerPromise,
    "value",
    "The caller should receive the result after release"
  );
});

/**
 * This test case ensures that releasing a paused call starts the original
 * method and leaves the caller waiting for its result.
 */
add_task(async function test_release_before_original_result_settles() {
  const originalResult = Promise.withResolvers();
  let started = false;
  const operation = {
    run() {
      started = true;

      return originalResult.promise;
    },
  };
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const result = operation.run();
  let delivered = false;
  result.then(() => {
    delivered = true;
  });

  try {
    await runController.waitForCapture();
    runController.releaseToCaller();

    await TestUtils.waitForTick();
    Assert.ok(started, "Release should run the captured call");
    Assert.ok(!delivered, "The caller should still be waiting for the method");
  } finally {
    originalResult.resolve("value");
  }

  Assert.equal(await result, "value", "The caller should receive the result");
  Assert.equal(
    await runController.runCapturedCall(),
    "value",
    "Release should leave the original result available to the test"
  );
});

/**
 * This test case ensures that starting a failing method keeps its rejection
 * available to the test while the caller waits for release.
 */
add_task(async function test_run_captured_call_rejection_remains_available() {
  const failure = new Error("run failed");
  const originalStarted = Promise.withResolvers();
  const operation = {
    async run() {
      originalStarted.resolve();
      throw failure;
    },
  };
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const callerPromise = operation.run();
  let callerError;

  callerPromise.catch(error => {
    callerError = error;
  });

  await runController.waitForCapture();
  const methodResultPromise = runController.runCapturedCall();
  await originalStarted.promise;

  PromiseTestUtils.ensureDOMPromiseRejectionsProcessed();
  PromiseTestUtils.assertNoUncaughtRejections();
  Assert.strictEqual(
    callerError,
    undefined,
    "The caller should still be waiting for the rejection"
  );

  await Assert.rejects(
    methodResultPromise,
    error => error === failure,
    "The test should see the original rejection before release"
  );

  const releasedPromise = runController.releaseToCaller();

  Assert.strictEqual(
    releasedPromise,
    callerPromise,
    "Release should return the same promise for a rejected call"
  );
  await Assert.rejects(
    releasedPromise,
    error => error === failure,
    "Awaiting release should report the original error"
  );
  Assert.strictEqual(
    callerError,
    failure,
    "The caller should receive the original rejection"
  );
});

/**
 * This test case ensures that a synchronous throw from the method
 * becomes a rejection that the caller receives only after release.
 */
add_task(async function test_synchronous_throw_becomes_rejection() {
  const failure = new Error("run failed before returning a promise");
  const operation = {
    run() {
      throw failure;
    },
  };
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  let delivered = false;
  const delivery = operation.run().finally(() => {
    delivered = true;
  });

  await runController.waitForCapture();
  await Assert.rejects(
    runController.runCapturedCall(),
    error => error === failure,
    "The test should receive the synchronous exception"
  );
  await TestUtils.waitForTick();
  Assert.ok(!delivered, "The caller should still be waiting for release");

  runController.releaseToCaller();
  await Assert.rejects(
    delivery,
    error => error === failure,
    "The caller should receive the original exception as a rejection"
  );
});

/**
 * This test case ensures that a thenable result is adopted with one read
 * of its `then` getter and with the original receiver.
 */
add_task(async function test_thenable_result_reads_then_once() {
  let thenReads = 0;
  const thenable = {
    value: "thenable value",
    get then() {
      if (++thenReads === 1) {
        return function (resolve) {
          resolve(this.value);
        };
      }
      return undefined;
    },
  };
  const operation = {
    run() {
      return thenable;
    },
  };
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const result = operation.run();

  await runController.waitForCapture();
  Assert.strictEqual(
    await runController.runCapturedCall(),
    "thenable value",
    "The test gets the value resolved by the thenable"
  );
  runController.releaseToCaller();
  Assert.strictEqual(
    await result,
    "thenable value",
    "The caller gets the same value"
  );
  Assert.equal(thenReads, 1, "The thenable's getter was read once");
});

/**
 * This test case ensures that a method which returns a plain value reports
 * the same error to the test and the caller.
 */
add_task(async function test_sync_return_reports_error() {
  const operation = {
    run() {
      return "value";
    },
  };
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const result = operation.run();

  await runController.waitForCapture();
  await Assert.rejects(
    runController.runCapturedCall(),
    /run must return a promise/,
    "Waiting for the result should detect a synchronous return"
  );
  runController.releaseToCaller();
  await Assert.rejects(
    result,
    /run must return a promise/,
    "The caller should receive the error for the invalid return value"
  );
});

/**
 * This test case ensures that an injected failure prevents the original
 * method from running, including when the control is disposed.
 */
add_task(async function test_reject_caller_promise_skips_original_method() {
  const reason = { name: "injected failure" };
  const operation = new TestOperation();
  let callerPromise;

  {
    using runController = IntegrationTestUtils.controlNextAsyncCall(
      operation,
      "run"
    );

    Assert.throws(
      () => runController.releaseToCaller(),
      /No captured call to run/,
      "Release requires a captured call"
    );

    callerPromise = operation.run("target");

    await runController.waitForCapture();
    runController.rejectCallerPromise(reason);

    Assert.throws(
      () => runController.runCapturedCall(),
      /The controller already chose to reject the call to run/,
      "Waiting for the result should not start an intentionally rejected call"
    );
    Assert.throws(
      () => runController.releaseToCaller(),
      /The controller already chose to reject the call to run/,
      "Release should not start an intentionally rejected call"
    );
    Assert.throws(
      () => runController.rejectCallerPromise(new Error("second reason")),
      /The controller already chose to reject the call to run/,
      "A second rejection should leave the first outcome intact"
    );
  }

  await Assert.rejects(
    callerPromise,
    error => error === reason,
    "Disposal preserves the rejection reason supplied by the test"
  );
  Assert.equal(
    operation.lastInput,
    null,
    "Rejecting and disposing should leave the method uncalled"
  );
});

/**
 * This test case ensures a test can inject a failure without providing a reason.
 */
add_task(async function test_reject_caller_promise_supplies_default_error() {
  const operation = new TestOperation();
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  runController.rejectCallerPromise();
  const result = operation.run();

  await Assert.rejects(
    result,
    error =>
      error.name === "Error" && error.message === "Controlled call rejected",
    "The caller should receive the default error"
  );
});

/**
 * This test case ensures that an early rejection reaches only the next call
 * and that later operations cannot change the chosen branch or reason.
 */
add_task(async function test_reject_caller_promise_before_capture() {
  const operation = new TestOperation();
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const reason = new Error("Queued failure");
  runController.rejectCallerPromise(reason);

  Assert.throws(
    () => runController.runCapturedCall(),
    /The controller already chose to reject the call to run/,
    "Waiting for the result cannot change the reject branch"
  );
  Assert.throws(
    () => runController.rejectCallerPromise(new Error("Second failure")),
    /The controller already chose to reject the call to run/,
    "A second rejection cannot change the reason"
  );

  const callerPromise = operation.run("target");
  await Assert.rejects(
    callerPromise,
    error => error === reason,
    "The caller gets the queued rejection"
  );
  await runController.waitForCapture();
  Assert.equal(operation.callCount, 0, "The method never ran");
  Assert.equal(
    await operation.run("next"),
    "value",
    "Later calls run normally"
  );
});

/**
 * This test case ensures that calling runCapturedCall() before capture
 * commits the controller to running the next matching call.
 */
add_task(async function test_run_before_capture_prevents_rejection() {
  const operation = new TestOperation();
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const methodResultPromise = runController.runCapturedCall();
  Assert.throws(
    () => runController.rejectCallerPromise(),
    /Cannot reject the call to run after choosing to run it/,
    "The run branch is already chosen before capture"
  );

  const callerPromise = operation.run("target");
  const outcomes = Promise.allSettled([methodResultPromise, callerPromise]);

  Assert.throws(
    () => runController.rejectCallerPromise(),
    /Cannot reject the call to run after choosing to run it/,
    "The test cannot reject the call after requesting its result"
  );
  Assert.equal(operation.lastInput, null, "The method has yet to run");

  runController.releaseToCaller();
  Assert.deepEqual(
    await outcomes,
    [
      { status: "fulfilled", value: "value" },
      { status: "fulfilled", value: "value" },
    ],
    "The test and the caller both receive the original result"
  );
});

/**
 * This test case ensures that once the real method is allowed to run, an
 * injected rejection cannot replace its outcome or restart it.
 */
add_task(async function test_reject_caller_promise_after_choosing_to_run() {
  for (const runOperation of ["runCapturedCall", "releaseToCaller"]) {
    const operation = new TestOperation();
    using runController = IntegrationTestUtils.controlNextAsyncCall(
      operation,
      "run"
    );
    const callerResult = operation.run();

    await runController.waitForCapture();
    runController[runOperation]();

    Assert.throws(
      () => runController.rejectCallerPromise(),
      /Cannot reject the call to run after choosing to run it/,
      `Rejecting after ${runOperation} should throw`
    );

    const result = runController.runCapturedCall();

    Assert.strictEqual(
      runController.runCapturedCall(),
      result,
      "Repeated waits should use the same promise"
    );
    runController.releaseToCaller();
    Assert.equal(await result, "value", "The test should see the real outcome");
    Assert.equal(
      await callerResult,
      "value",
      "The caller should receive the real outcome"
    );
    Assert.equal(operation.callCount, 1, "The method should run only once");
  }
});

/**
 * This test case ensures that leaving a scope after an early-release error
 * removes the unused stub and cancels the capture wait.
 */
add_task(async function test_disposal_removes_an_unused_stub() {
  const operation = new TestOperation();
  const original = operation.run;
  let capturePromise;
  Assert.throws(
    () => {
      using runController = IntegrationTestUtils.controlNextAsyncCall(
        operation,
        "run"
      );
      capturePromise = runController.waitForCapture();
      runController.releaseToCaller();
    },
    /No captured call to run/,
    "Releasing before the method is called should throw"
  );

  await Assert.rejects(
    Promise.race([capturePromise, TestUtils.waitForTick()]),
    error => error.name === "AbortError",
    "Disposal should cancel the capture wait"
  );
  Assert.strictEqual(
    operation.run,
    original,
    "Leaving the scope with an error should remove the unused stub"
  );
  Assert.equal(await operation.run(), "value", "The method should work");
});

/**
 * This test case ensures that two early result waits and disposal after
 * capture all use the same execution of the captured call.
 */
add_task(async function test_disposal_releases_call_with_early_result_waits() {
  const operation = new TestOperation();
  let firstResultPromise;
  let secondResultPromise;
  let callerPromise;

  {
    using runController = IntegrationTestUtils.controlNextAsyncCall(
      operation,
      "run"
    );
    firstResultPromise = runController.runCapturedCall();
    secondResultPromise = runController.runCapturedCall();
    callerPromise = operation.run("target", "original result");

    Assert.equal(
      operation.callCount,
      0,
      "The method is paused before disposal"
    );
  }

  Assert.deepEqual(
    await Promise.all([firstResultPromise, secondResultPromise, callerPromise]),
    ["original result", "original result", "original result"],
    "Both waits and the caller receive the original result"
  );
  Assert.equal(operation.callCount, 1, "The captured call ran once");
});

/**
 * This test case ensures that restoring a controller after choosing to
 * run the method delivers the original outcome to both the test and caller.
 */
add_task(async function test_result_remains_available_after_restore() {
  const originalResult = Promise.withResolvers();
  const operation = {
    run() {
      return originalResult.promise;
    },
  };
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const callerPromise = operation.run();
  let delivered = false;
  callerPromise.then(() => {
    delivered = true;
  });

  try {
    await runController.waitForCapture();
    runController.runCapturedCall();
    runController.restore();
    await TestUtils.waitForTick();
    Assert.ok(!delivered, "Restore should leave the original work pending");
  } finally {
    originalResult.resolve("value");
  }

  Assert.equal(
    await callerPromise,
    "value",
    "The caller should receive the result without an explicit release"
  );
  Assert.equal(
    await runController.runCapturedCall(),
    "value",
    "Restore should leave the original result available to the test"
  );
  Assert.strictEqual(
    runController.releaseToCaller(),
    callerPromise,
    "Release should return the same caller promise after restore"
  );
});

/**
 * This test case ensures that the caller stays pending after the original
 * method rejects until the control's `using` scope exits.
 */
add_task(async function test_disposal_releases_a_held_rejection() {
  const failure = new Error("run failed");
  const operation = {
    async run() {
      throw failure;
    },
  };
  let delivery;

  {
    using runController = IntegrationTestUtils.controlNextAsyncCall(
      operation,
      "run"
    );
    const methodResultPromise = runController.runCapturedCall();
    const callerPromise = operation.run();
    let delivered = false;
    delivery = callerPromise.finally(() => {
      delivered = true;
    });

    await TestUtils.waitForTick();
    PromiseTestUtils.ensureDOMPromiseRejectionsProcessed();
    PromiseTestUtils.assertNoUncaughtRejections();
    Assert.ok(!delivered, "The rejection should remain held");

    await Assert.rejects(
      methodResultPromise,
      error => error === failure,
      "The test can await an early run's rejection after the method finishes"
    );
  }

  await Assert.rejects(
    delivery,
    error => error === failure,
    "The caller should receive the original rejection"
  );
});

/**
 * This test case ensures that restoring an unused controller discards its
 * queued rejection and cancels the capture and result waits.
 */
add_task(async function test_restore_discards_queued_rejection() {
  const operation = new TestOperation();
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const capturePromise = runController.waitForCapture();

  runController.rejectCallerPromise();
  runController.restore();

  for (const wait of [capturePromise, runController.runCapturedCall()]) {
    await Assert.rejects(
      wait,
      error => error.name === "AbortError",
      "Restoring before capture cancels the wait"
    );
  }
  Assert.throws(
    () => runController.rejectCallerPromise(),
    /No captured call to run/,
    "A restored controller cannot queue another rejection"
  );
  Assert.equal(await operation.run("target"), "value", "The method runs");
});

/**
 * This test case ensures that leaving a scope with an error cancels a
 * captured call before the method runs and preserves the original exception.
 */
add_task(async function test_disposal_aborts_a_captured_call_on_error() {
  const operation = new TestOperation();
  const failure = new Error("Failure while the call is paused");
  let callerPromise;

  await Assert.rejects(
    (async () => {
      using runController = IntegrationTestUtils.controlNextAsyncCall(
        operation,
        "run"
      );
      callerPromise = operation.run("target");
      await runController.waitForCapture();
      throw failure;
    })(),
    error => error === failure,
    "Disposal preserves the original exception"
  );

  PromiseTestUtils.ensureDOMPromiseRejectionsProcessed();
  PromiseTestUtils.assertNoUncaughtRejections();
  await Assert.rejects(
    callerPromise,
    error => error.name === "AbortError",
    "Disposal rejects the caller's promise with AbortError"
  );
  Assert.equal(operation.callCount, 0, "Disposal never starts the method");
});

/**
 * This test case ensures that repeated restore() cannot restart a canceled
 * call and that subsequent calls still run normally.
 */
add_task(async function test_cancellation_is_final_after_restore() {
  const operation = new TestOperation();
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const callerPromise = operation.run("canceled call");
  await runController.waitForCapture();

  runController.restore();
  runController.restore();

  await runController.waitForCapture();
  const methodResultPromise = runController.runCapturedCall();

  PromiseTestUtils.ensureDOMPromiseRejectionsProcessed();
  PromiseTestUtils.assertNoUncaughtRejections();

  let abortReason;
  await Assert.rejects(
    callerPromise,
    error => {
      abortReason = error;
      return error.name === "AbortError";
    },
    "Restore rejects the caller's promise with AbortError"
  );
  await Assert.rejects(
    methodResultPromise,
    error => error === abortReason,
    "Waiting for the result reports the caller's AbortError"
  );
  for (const method of ["releaseToCaller", "rejectCallerPromise"]) {
    Assert.throws(
      () => runController[method](),
      /AbortError: Captured call to run was canceled by restore\(\)/,
      `${method} cannot change the canceled call's outcome`
    );
  }
  Assert.equal(operation.callCount, 0, "The canceled call never ran");

  Assert.equal(await operation.run("later call"), "value");
  Assert.equal(operation.lastInput, "later call", "Later calls run normally");
});

/**
 * This test case ensures that repeated cleanup leaves a newer controller waiting.
 */
add_task(async function test_manual_restore_is_idempotent() {
  const operation = new TestOperation();
  const original = operation.run;
  let nextRunController;

  try {
    {
      using runController = IntegrationTestUtils.controlNextAsyncCall(
        operation,
        "run"
      );
      const methodResultPromise = runController.runCapturedCall();
      runController.restore();

      PromiseTestUtils.ensureDOMPromiseRejectionsProcessed();
      PromiseTestUtils.assertNoUncaughtRejections();

      await Assert.rejects(
        Promise.race([runController.waitForCapture(), TestUtils.waitForTick()]),
        error => error.name === "AbortError",
        "Manual restore cancels capture for later observers"
      );
      Assert.strictEqual(
        operation.run,
        original,
        "Manual restore removes the stub"
      );
      await Assert.rejects(
        methodResultPromise,
        error => error.name === "AbortError",
        "Restore cancels an outstanding result wait"
      );
      await Assert.rejects(
        runController.runCapturedCall(),
        error => error.name === "AbortError",
        "Restore cancels result waits from later observers"
      );

      nextRunController = IntegrationTestUtils.controlNextAsyncCall(
        operation,
        "run"
      );
      runController.restore();
    }

    const result = operation.run();

    Assert.equal(
      await nextRunController.runCapturedCall(),
      "value",
      "Repeated restore and disposal should leave the newer controller waiting"
    );
    nextRunController.releaseToCaller();
    Assert.equal(
      await result,
      "value",
      "The newer hold should release normally"
    );
  } finally {
    nextRunController?.restore();
  }
});

/**
 * This test case ensures that restoring a hook leaves a replacement getter
 * untouched and allows a new controller to be created.
 */
add_task(async function test_restore_leaves_replacement_getter_alone() {
  const operation = new TestOperation();
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const replacement = {
    configurable: true,
    get() {
      throw new Error("Cleanup should not call the replacement getter");
    },
  };
  Object.defineProperty(operation, "run", replacement);

  try {
    runController.restore();
    Assert.strictEqual(
      Object.getOwnPropertyDescriptor(operation, "run").get,
      replacement.get,
      "Restore should leave the replacement in place"
    );
  } finally {
    delete operation.run;
  }

  using nextRunController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const result = operation.run();
  nextRunController.releaseToCaller();
  Assert.equal(await result, "value", "The method can be controlled again");
});

/**
 * This test case ensures that calling a saved wrapper after restore leaves
 * a newer controller waiting.
 */
add_task(async function test_stale_wrapper_preserves_new_control() {
  const operation = new TestOperation();
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const savedRun = operation.run.bind(operation);
  runController.restore();

  using nextRunController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const stubbedRun = operation.run;
  const savedResult = savedRun("saved call");
  Assert.strictEqual(
    operation.run,
    stubbedRun,
    "The new wrapper remains installed"
  );
  Assert.equal(
    operation.lastInput,
    "saved call",
    "The saved call runs normally"
  );
  Assert.equal(await savedResult, "value", "The saved call gets its result");

  const nextResult = operation.run("current call");
  nextRunController.releaseToCaller();
  Assert.equal(
    await nextResult,
    "value",
    "The new control can release its call"
  );
});

/**
 * This test case ensures that restoring Sinon's default sandbox leaves
 * controller-owned hooks and replaced methods alone.
 */
add_task(async function test_controller_uses_a_private_sandbox() {
  const retiredOperation = new TestOperation();
  const operation = new TestOperation();
  const unrelatedOperation = new TestOperation();
  const unrelatedRun = unrelatedOperation.run;

  {
    using runController = IntegrationTestUtils.controlNextAsyncCall(
      retiredOperation,
      "run"
    );
    runController.restore();
  }
  const replacement = async () => "replacement";
  retiredOperation.run = replacement;

  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const stubbedRun = operation.run;
  sinon.stub(unrelatedOperation, "run").resolves("stubbed");
  sinon.restore();

  Assert.strictEqual(
    unrelatedOperation.run,
    unrelatedRun,
    "Sinon restored the method stubbed in its default sandbox"
  );
  Assert.strictEqual(
    operation.run,
    stubbedRun,
    "The controller's wrapper is still installed"
  );
  Assert.strictEqual(
    retiredOperation.run,
    replacement,
    "An old controller cannot restore over a replacement"
  );

  const result = operation.run();
  runController.releaseToCaller();
  Assert.equal(
    await result,
    "value",
    "The controller can still capture a call"
  );
});

/**
 * This test case ensures that a promise-returning method can be controlled
 * through the same global property its caller uses.
 */
add_task(async function test_controls_global_method() {
  const operation = new TestOperation();
  globalThis.asyncControlTestOperation = operation.run.bind(operation);

  try {
    using asyncControlTestOperationController =
      IntegrationTestUtils.controlNextAsyncCall(
        globalThis,
        "asyncControlTestOperation"
      );
    const result = globalThis.asyncControlTestOperation("target");

    await asyncControlTestOperationController.waitForCapture();
    Assert.equal(operation.lastInput, null, "The global call should be paused");
    asyncControlTestOperationController.releaseToCaller();
    Assert.equal(
      await result,
      "value",
      "The global caller should get the result"
    );
  } finally {
    delete globalThis.asyncControlTestOperation;
  }
});

/**
 * This test case ensures that controllers can independently capture different
 * methods on the same target and same-named methods on separate targets.
 */
add_task(async function test_independent_static_and_instance_controllers() {
  using staticPrepareController = IntegrationTestUtils.controlNextAsyncCall(
    TestOperation,
    "prepare"
  );
  using getReceiverController = IntegrationTestUtils.controlNextAsyncCall(
    TestOperation,
    "getReceiver"
  );
  using instancePrepareController = IntegrationTestUtils.controlNextAsyncCall(
    TestOperation.prototype,
    "prepare"
  );

  const operation = new TestOperation();
  const staticResult = TestOperation.prepare();
  const receiverResult = TestOperation.getReceiver();
  const instanceResult = operation.prepare();

  staticPrepareController.releaseToCaller();
  getReceiverController.releaseToCaller();
  instancePrepareController.releaseToCaller();

  Assert.equal(
    (await staticResult).implementation,
    "base static",
    "The class selects the static method"
  );
  Assert.strictEqual(
    await receiverResult,
    TestOperation,
    "The second static method is captured independently"
  );
  Assert.equal(
    (await instanceResult).implementation,
    "base instance",
    "The prototype selects the instance method"
  );
});

/**
 * This test case ensures that a class target requires a static method, even
 * when its prototype has a method of the same name.
 */
add_task(async function test_class_target_never_falls_back_to_prototype() {
  class Operation {
    static label = "static label";

    async name() {
      return "instance name";
    }

    async length() {
      return "instance length";
    }

    async label() {
      return "instance label";
    }

    async sync() {
      return "instance sync";
    }
  }

  const operation = new Operation();

  for (const method of ["name", "length", "label", "sync"]) {
    Assert.throws(
      () => IntegrationTestUtils.controlNextAsyncCall(Operation, method),
      new RegExp(`Expected ${method} to be a method`),
      "The class must have the requested static method"
    );

    using controller = IntegrationTestUtils.controlNextAsyncCall(
      Operation.prototype,
      method
    );
    const result = operation[method]();
    controller.releaseToCaller();
    Assert.equal(
      await result,
      `instance ${method}`,
      "The controller captures the instance method call"
    );
  }
});

/**
 * This test case ensures that controllers on derived targets capture inherited
 * methods and remove their temporary own properties after capture.
 */
add_task(async function test_controls_inherited_static_and_instance_methods() {
  const derivedPrototype = DerivedTestOperation.prototype;
  using staticController = IntegrationTestUtils.controlNextAsyncCall(
    DerivedTestOperation,
    "getReceiver"
  );
  using instanceController = IntegrationTestUtils.controlNextAsyncCall(
    derivedPrototype,
    "getReceiver"
  );

  const baseOperation = new TestOperation();
  Assert.strictEqual(
    await TestOperation.getReceiver(),
    TestOperation,
    "The base static method runs while the derived controller waits"
  );
  Assert.strictEqual(
    await baseOperation.getReceiver(),
    baseOperation,
    "The base instance method runs while the derived controller waits"
  );

  const derivedOperation = new DerivedTestOperation();
  const staticResult = DerivedTestOperation.getReceiver();
  const instanceResult = derivedOperation.getReceiver();
  staticController.releaseToCaller();
  instanceController.releaseToCaller();

  Assert.strictEqual(
    await staticResult,
    DerivedTestOperation,
    "The inherited static method receives the derived class"
  );
  Assert.strictEqual(
    await instanceResult,
    derivedOperation,
    "The inherited instance method receives the derived instance"
  );
  Assert.ok(
    !Object.hasOwn(DerivedTestOperation, "getReceiver"),
    "Capture removes the class's temporary own method"
  );
  Assert.ok(
    !Object.hasOwn(derivedPrototype, "getReceiver"),
    "Capture removes the prototype's temporary own method"
  );
});

/**
 * This test case ensures that a controller on a base prototype captures
 * an inherited instance method before it runs.
 */
add_task(async function test_base_prototype_captures_inherited_calls() {
  const operation = new DerivedTestOperation();
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    TestOperation.prototype,
    "run"
  );

  const result = operation.run("inherited");
  await runController.waitForCapture();
  Assert.equal(operation.callCount, 0, "The inherited method has yet to run");

  runController.releaseToCaller();

  Assert.equal(await result, "value", "The caller gets the base result");
  Assert.equal(operation.callCount, 1, "The base method runs once");
  Assert.equal(
    operation.lastInput,
    "inherited",
    "The base method gets its input"
  );
});

/**
 * This test case ensures that a class and its prototype each select their
 * own implementation when both classes define static and instance methods
 * with the same name.
 */
add_task(async function test_controls_same_named_base_and_derived_methods() {
  for (const [Operation, expectedImplementation] of [
    [TestOperation, "base"],
    [DerivedTestOperation, "derived"],
  ]) {
    using staticController = IntegrationTestUtils.controlNextAsyncCall(
      Operation,
      "prepare"
    );
    using instanceController = IntegrationTestUtils.controlNextAsyncCall(
      Operation.prototype,
      "prepare"
    );

    const staticResult = Operation.prepare();
    const instanceResult = new Operation().prepare();

    staticController.releaseToCaller();
    instanceController.releaseToCaller();

    Assert.equal(
      (await staticResult).implementation,
      `${expectedImplementation} static`,
      `The class target captures ${Operation.name}.prepare()`
    );
    Assert.equal(
      (await instanceResult).implementation,
      `${expectedImplementation} instance`,
      `The prototype target captures an instance method on ${Operation.name}`
    );
  }
});

/**
 * This test case ensures that a base class controller captures static calls
 * through super while a standalone static override runs independently.
 */
add_task(async function test_base_class_captures_static_super_call() {
  using prepareController = IntegrationTestUtils.controlNextAsyncCall(
    TestOperation,
    "prepare"
  );

  const independentResult = DerivedTestOperation.prepare();
  const delegatedResult = DerivedTestOperation.prepare({ useBase: true });

  await prepareController.waitForCapture();
  Assert.equal(
    (await independentResult).implementation,
    "derived static",
    "The independent static override finishes while the call to super is held"
  );

  prepareController.releaseToCaller();

  const { implementation, receiver } = await delegatedResult;
  Assert.equal(
    implementation,
    "base static",
    "The call to super runs the base method"
  );
  Assert.strictEqual(
    receiver,
    DerivedTestOperation,
    "The static call to super preserves the derived class as its receiver"
  );
});

/**
 * This test case ensures that a base prototype controller captures instance
 * calls through super while a standalone instance override runs independently.
 */
add_task(async function test_base_prototype_captures_instance_super_call() {
  const operation = new DerivedTestOperation();
  using prepareController = IntegrationTestUtils.controlNextAsyncCall(
    TestOperation.prototype,
    "prepare"
  );

  const independentResult = operation.prepare();
  const delegatedResult = operation.prepare({ useBase: true });

  await prepareController.waitForCapture();
  Assert.equal(
    (await independentResult).implementation,
    "derived instance",
    "The independent instance override finishes while the call to super is held"
  );

  prepareController.releaseToCaller();

  const { implementation, receiver } = await delegatedResult;
  Assert.equal(
    implementation,
    "base instance",
    "The call to super runs the base method"
  );
  Assert.strictEqual(
    receiver,
    operation,
    "The instance call to super preserves the derived instance as its receiver"
  );
});

/**
 * This test case ensures that a subclass can control its own static method.
 */
add_task(async function test_subclass_controls_its_own_static_method() {
  using finishController = IntegrationTestUtils.controlNextAsyncCall(
    DerivedTestOperation,
    "finish"
  );

  const result = DerivedTestOperation.finish();
  await finishController.waitForCapture();
  finishController.releaseToCaller();

  Assert.equal(await result, "static finish", "Runs the static method");
});

/**
 * This test case ensures that a base class cannot control a static method
 * defined only on a subclass.
 */
add_task(function test_base_class_cannot_control_subclass_static_method() {
  Assert.throws(
    () =>
      IntegrationTestUtils.controlNextAsyncCall(
        TestOperation,
        "finish"
      ).restore(),
    /Expected finish to be a method/,
    "The base class cannot control the subclass's static finish method"
  );
});

/**
 * This test case ensures that a subclass prototype can control its own
 * instance method.
 */
add_task(
  async function test_subclass_prototype_controls_its_own_instance_method() {
    const operation = new DerivedTestOperation();
    using finishController = IntegrationTestUtils.controlNextAsyncCall(
      DerivedTestOperation.prototype,
      "finish"
    );

    const result = operation.finish();
    await finishController.waitForCapture();
    finishController.releaseToCaller();

    Assert.equal(await result, "instance finish", "Runs the instance method");
  }
);

/**
 * This test case ensures that a base prototype cannot control an instance
 * method defined only on a subclass prototype.
 */
add_task(
  function test_base_prototype_cannot_control_subclass_instance_method() {
    Assert.throws(
      () =>
        IntegrationTestUtils.controlNextAsyncCall(
          TestOperation.prototype,
          "finish"
        ).restore(),
      /Expected finish to be a method/,
      "The base prototype cannot control the subclass's instance finish method"
    );
  }
);

/**
 * This test case ensures that a failed attempt to create a second controller
 * leaves the first controller waiting for a call.
 */
add_task(async function test_duplicate_controller_preserves_first() {
  const operation = new TestOperation();
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );

  Assert.throws(
    () => IntegrationTestUtils.controlNextAsyncCall(operation, "run").restore(),
    error => error.name === "TypeError",
    "Creating a second controller for the same method should throw"
  );

  const result = operation.run();

  Assert.equal(
    await runController.runCapturedCall(),
    "value",
    "The first controller still captures the call"
  );
  runController.releaseToCaller();
  Assert.equal(
    await result,
    "value",
    "The first controller releases the result"
  );
});

/**
 * This test case ensures that instance controllers can wait independently and
 * that a prototype controller can be created once both calls are captured.
 */
add_task(
  async function test_instance_controls_block_prototype_until_captured() {
    const firstOperation = new TestOperation("first");
    const secondOperation = new TestOperation("second");
    using firstRunController = IntegrationTestUtils.controlNextAsyncCall(
      firstOperation,
      "run"
    );
    using secondRunController = IntegrationTestUtils.controlNextAsyncCall(
      secondOperation,
      "run"
    );

    Assert.throws(
      () =>
        IntegrationTestUtils.controlNextAsyncCall(
          TestOperation.prototype,
          "run"
        ).restore(),
      /A controller for run is already waiting on an overlapping target/,
      "Creating a prototype controller fails while both instance controllers are waiting"
    );

    const firstResult = firstOperation.run("first call");
    await firstRunController.waitForCapture();
    Assert.throws(
      () =>
        IntegrationTestUtils.controlNextAsyncCall(
          TestOperation.prototype,
          "run"
        ).restore(),
      /A controller for run is already waiting on an overlapping target/,
      "The remaining instance control still blocks the prototype"
    );

    const secondResult = secondOperation.run("second call");
    await secondRunController.waitForCapture();
    using prototypeRunController = IntegrationTestUtils.controlNextAsyncCall(
      TestOperation.prototype,
      "run"
    );
    Assert.equal(
      firstOperation.lastInput,
      null,
      "The first call is still paused"
    );
    Assert.equal(
      secondOperation.lastInput,
      null,
      "The second call is still paused"
    );

    const prototypeResult = firstOperation.run("prototype call");
    await prototypeRunController.waitForCapture();
    prototypeRunController.releaseToCaller();
    Assert.equal(
      await prototypeResult,
      "first",
      "The prototype captures a later call"
    );
    Assert.equal(
      firstOperation.lastInput,
      "prototype call",
      "The later call runs first"
    );

    firstRunController.releaseToCaller();
    secondRunController.releaseToCaller();
    Assert.equal(
      await firstResult,
      "first",
      "The first control releases its call"
    );
    Assert.equal(
      await secondResult,
      "second",
      "The second control releases its call"
    );
    Assert.equal(
      firstOperation.lastInput,
      "first call",
      "The first call runs on release"
    );
  }
);

/**
 * This test case ensures that a prototype controller waiting for a call
 * blocks instance controllers even when its predicate excludes those instances.
 */
add_task(async function test_prototype_control_blocks_instance_controls() {
  const firstOperation = new TestOperation("first");
  const secondOperation = new TestOperation("second");
  const selectedOperation = new TestOperation("selected");
  using prototypeRunController = IntegrationTestUtils.controlNextAsyncCall(
    TestOperation.prototype,
    "run",
    receiver => receiver === selectedOperation
  );

  for (const operation of [firstOperation, secondOperation]) {
    Assert.throws(
      () =>
        IntegrationTestUtils.controlNextAsyncCall(operation, "run").restore(),
      /A controller for run is already waiting on an overlapping target/,
      "The prototype controller blocks creation of a controller on an excluded instance"
    );
    await operation.run("unmatched");
    Assert.equal(
      operation.lastInput,
      "unmatched",
      "An excluded call runs normally"
    );
  }

  const selectedResult = selectedOperation.run("selected");
  await prototypeRunController.waitForCapture();
  using firstRunController = IntegrationTestUtils.controlNextAsyncCall(
    firstOperation,
    "run"
  );
  using secondRunController = IntegrationTestUtils.controlNextAsyncCall(
    secondOperation,
    "run"
  );
  Assert.equal(
    selectedOperation.lastInput,
    null,
    "The prototype call is still paused"
  );

  const firstResult = firstOperation.run("first call");
  const secondResult = secondOperation.run("second call");
  firstRunController.releaseToCaller();
  secondRunController.releaseToCaller();
  prototypeRunController.releaseToCaller();
  Assert.equal(
    await firstResult,
    "first",
    "The first instance captures its own call"
  );
  Assert.equal(
    await secondResult,
    "second",
    "The second instance captures its own call"
  );
  Assert.equal(
    await selectedResult,
    "selected",
    "The prototype still releases its call"
  );
});

/**
 * This test case ensures that restoring or disposing an unused controller
 * allows another controller to be created on an overlapping target.
 */
add_task(async function test_restore_unused_control_clears_overlap() {
  const operation = new TestOperation();
  using instanceRunController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  instanceRunController.restore();

  {
    using prototypeRunController = IntegrationTestUtils.controlNextAsyncCall(
      TestOperation.prototype,
      "run"
    );
    Assert.ok(
      prototypeRunController,
      "Restoring the instance controller lets us create a prototype controller"
    );
    instanceRunController.restore();
    Assert.throws(
      () =>
        IntegrationTestUtils.controlNextAsyncCall(operation, "run").restore(),
      /A controller for run is already waiting on an overlapping target/,
      "Restoring the old instance leaves the prototype controller waiting"
    );
  }

  using nextRunController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const result = operation.run();
  nextRunController.releaseToCaller();
  Assert.equal(
    await result,
    "value",
    "Disposal lets us create an instance controller again"
  );
});

/**
 * This test case ensures that a base class and a derived class cannot both
 * wait for the same static method, and that capture preserves the receiver.
 */
add_task(async function test_inherited_static_controllers_overlap() {
  for (const [owner, overlappingOwner] of [
    [TestOperation, DerivedTestOperation],
    [DerivedTestOperation, TestOperation],
  ]) {
    using getReceiverController = IntegrationTestUtils.controlNextAsyncCall(
      owner,
      "getReceiver"
    );

    Assert.throws(
      () =>
        IntegrationTestUtils.controlNextAsyncCall(
          overlappingOwner,
          "getReceiver"
        ).restore(),
      /A controller for getReceiver is already waiting on an overlapping target/,
      `The controller on ${owner.name} blocks a controller on ${overlappingOwner.name}`
    );

    const callerPromise = DerivedTestOperation.getReceiver();
    await getReceiverController.waitForCapture();
    getReceiverController.releaseToCaller();

    Assert.strictEqual(
      await callerPromise,
      DerivedTestOperation,
      "The inherited static method runs with the derived class as its receiver"
    );
  }
});

/**
 * This test case ensures that either prototype can capture an inherited
 * method invoked directly on the derived prototype.
 */
add_task(async function test_overlapping_prototypes_capture_inherited_method() {
  const basePrototype = TestOperation.prototype;
  const derivedPrototype = DerivedTestOperation.prototype;

  for (const [owner, overlappingOwner] of [
    [basePrototype, derivedPrototype],
    [derivedPrototype, basePrototype],
  ]) {
    using getReceiverController = IntegrationTestUtils.controlNextAsyncCall(
      owner,
      "getReceiver"
    );

    Assert.throws(
      () =>
        IntegrationTestUtils.controlNextAsyncCall(
          overlappingOwner,
          "getReceiver"
        ).restore(),
      /A controller for getReceiver is already waiting on an overlapping target/,
      "The other prototype cannot control the inherited method while waiting"
    );

    const result = derivedPrototype.getReceiver();
    await getReceiverController.waitForCapture();

    using nextController = IntegrationTestUtils.controlNextAsyncCall(
      overlappingOwner,
      "getReceiver"
    );
    nextController.restore();
    getReceiverController.releaseToCaller();

    Assert.strictEqual(
      await result,
      derivedPrototype,
      "The direct prototype call preserves the derived prototype as its receiver"
    );
  }
});

/**
 * This test case ensures that overrides do not make related targets eligible
 * to wait on the same method name concurrently.
 */
add_task(function test_overriding_methods_still_have_overlapping_targets() {
  for (const [firstTarget, secondTarget] of [
    [TestOperation, DerivedTestOperation],
    [DerivedTestOperation, TestOperation],
    [TestOperation.prototype, DerivedTestOperation.prototype],
    [DerivedTestOperation.prototype, TestOperation.prototype],
  ]) {
    using firstController = IntegrationTestUtils.controlNextAsyncCall(
      firstTarget,
      "prepare"
    );

    Assert.throws(
      () =>
        IntegrationTestUtils.controlNextAsyncCall(
          secondTarget,
          "prepare"
        ).restore(),
      /A controller for prepare is already waiting on an overlapping target/,
      "Related targets conflict even when both define the method"
    );

    firstController.restore();
    using secondController = IntegrationTestUtils.controlNextAsyncCall(
      secondTarget,
      "prepare"
    );
    Assert.ok(
      secondController,
      "Restoring the first controller clears overlap"
    );
  }
});

/**
 * This test case ensures that a method with a name JavaScript may invoke
 * implicitly can still be controlled when the test selects that name.
 */
add_task(async function test_controls_explicitly_named_to_json_method() {
  const operation = {
    async toJSON() {
      return "value";
    },
  };

  using toJSONController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "toJSON"
  );
  const callerPromise = operation.toJSON();

  await toJSONController.waitForCapture();

  toJSONController.releaseToCaller();
  Assert.equal(await callerPromise, "value", "The caller gets the result");
});

/**
 * This test case ensures that function built-ins do not interfere with
 * controlling inherited methods named call and bind.
 */
add_task(async function test_inherited_methods_named_call_and_bind() {
  class Operation {
    async call() {
      return "instance call";
    }

    async bind() {
      return "instance bind";
    }

    static async bind() {
      return "static bind";
    }
  }
  class DerivedOperation extends Operation {}

  using callController = IntegrationTestUtils.controlNextAsyncCall(
    DerivedOperation.prototype,
    "call"
  );
  using bindController = IntegrationTestUtils.controlNextAsyncCall(
    DerivedOperation,
    "bind"
  );

  Assert.strictEqual(
    DerivedOperation.call,
    Function.prototype.call,
    "Installing the instance controller leaves the built-in unchanged"
  );

  const operation = new DerivedOperation();
  const callResult = operation.call();
  const bindResult = DerivedOperation.bind();
  callController.releaseToCaller();
  bindController.releaseToCaller();

  Assert.equal(await callResult, "instance call", "Captures the instance call");
  Assert.equal(await bindResult, "static bind", "Captures the static bind");
  Assert.equal(
    await operation.bind(),
    "instance bind",
    "The instance bind runs independently"
  );
});

/**
 * This test case ensures that a captured call and a saved wrapper both
 * run the original method even when the method shadows Function.prototype.apply.
 */
add_task(async function test_original_method_with_own_apply_property() {
  const operation = new TestOperation();
  operation.run = Object.assign(operation.run.bind(operation), {
    apply: undefined,
  });

  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const savedRun = operation.run.bind(operation);
  const result = operation.run("captured call", "captured result");
  await runController.waitForCapture();

  Assert.equal(
    await savedRun("saved call", "saved result"),
    "saved result",
    "The saved wrapper runs the original method after capture"
  );

  runController.releaseToCaller();
  Assert.equal(
    await result,
    "captured result",
    "The controller runs the captured call when released"
  );
});

/**
 * This test case ensures that creating a controller for a non-function
 * property fails and leaves the target unchanged.
 */
add_task(function test_invalid_method_leaves_owner_untouched() {
  const operation = new TestOperation();
  operation.status = "ready";
  const original = operation.run;

  Assert.throws(
    () => IntegrationTestUtils.controlNextAsyncCall(operation, "status"),
    /Expected status to be a method/,
    "Creating a controller for a non-function property should throw"
  );
  Assert.strictEqual(operation.run, original, "The method should be unchanged");
  Assert.equal(operation.status, "ready", "The property should be unchanged");
});

/**
 * This test case ensures that a controller requires an object and an explicit
 * method name, and that a failed setup leaves the target available to control.
 */
add_task(async function test_invalid_target_leaves_method_available() {
  const operation = new TestOperation();

  Assert.throws(
    () => IntegrationTestUtils.controlNextAsyncCall(null, "run"),
    /The method owner must be an object/
  );
  Assert.throws(
    () => IntegrationTestUtils.controlNextAsyncCall(operation, 0),
    /The method name must be a string/
  );
  Assert.throws(
    () => IntegrationTestUtils.controlNextAsyncCall(operation, "missing"),
    /Expected missing to be a method/
  );

  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const callerPromise = operation.run("target");

  await runController.waitForCapture();
  Assert.equal(
    operation.callCount,
    0,
    "The controller captures the valid call"
  );

  runController.releaseToCaller();
  Assert.equal(await callerPromise, "value", "The caller gets the result");
});

/**
 * This test case ensures that own and inherited accessors are rejected
 * without evaluating their getters.
 */
add_task(function test_callable_accessor_cannot_be_controlled() {
  const operation = new TestOperation();
  let getterReads = 0;
  const target = {
    get run() {
      ++getterReads;
      return operation.run;
    },
  };
  const original = Object.getOwnPropertyDescriptor(target, "run");

  for (const owner of [target, Object.create(target)]) {
    Assert.throws(
      () => IntegrationTestUtils.controlNextAsyncCall(owner, "run"),
      /Cannot control accessor run/,
      "Creating a controller for the accessor should throw"
    );
  }
  Assert.equal(
    getterReads,
    0,
    "Creating a controller should leave the getter unread"
  );
  Assert.deepEqual(
    Object.getOwnPropertyDescriptor(target, "run"),
    original,
    "The accessor should be unchanged"
  );
});

/**
 * This test case ensures that creating a controller for a static accessor
 * fails without reading the accessor or affecting the instance method.
 */
add_task(async function test_rejects_static_accessors() {
  let getterReads = 0;
  class Operation extends TestOperation {
    static get run() {
      getterReads++;

      return async () => 42;
    }
  }
  class DerivedOperation extends Operation {}

  for (const owner of [Operation, DerivedOperation]) {
    Assert.throws(
      () => IntegrationTestUtils.controlNextAsyncCall(owner, "run").restore(),
      /Cannot control accessor run/,
      "A static accessor should prevent creating a controller for that property"
    );
  }

  const operation = new DerivedOperation();
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    DerivedOperation.prototype,
    "run"
  );
  const result = operation.run("target");

  await runController.waitForCapture();
  Assert.equal(operation.lastInput, null, "The instance call was captured");

  runController.releaseToCaller();
  Assert.equal(
    await result,
    "value",
    "The instance method remains controllable"
  );
  Assert.equal(
    getterReads,
    0,
    "Creating a controller should leave the static getter unread"
  );
});

/**
 * This test case ensures that a controller cannot leave a permanent own
 * property when the original method is inherited and non-configurable.
 */
add_task(function test_rejects_nonconfigurable_inherited_method() {
  const originalRun = TestOperation.prototype.run;
  const sealedPrototype = Object.seal({ run: originalRun });
  const frozenPrototype = Object.freeze({ run: originalRun });

  for (const prototype of [sealedPrototype, frozenPrototype]) {
    const operation = Object.create(prototype);

    Assert.throws(
      () => IntegrationTestUtils.controlNextAsyncCall(operation, "run"),
      /Cannot control inherited non-configurable method run/,
      "Creating a controller for the inherited method should throw"
    );
    Assert.ok(!Object.hasOwn(operation, "run"), "No stub should be installed");
    Assert.strictEqual(operation.run, originalRun, "The method is unchanged");
  }
});

/**
 * This test case ensures that a control pauses the first matching invocation
 * and leaves calls with other arguments or receivers unaffected.
 */
add_task(async function test_pauses_only_the_first_matching_call() {
  const selectedOperation = new TestOperation("selected");
  const otherOperation = new TestOperation("other");
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    TestOperation.prototype,
    "run",
    (receiver, [input]) => receiver === selectedOperation && input === "target"
  );
  let captured = false;
  runController.waitForCapture().then(() => {
    captured = true;
  });

  Assert.equal(
    await otherOperation.run("target"),
    "other",
    "A call on another receiver should proceed"
  );
  const skippedResult = selectedOperation.run("other");
  Assert.equal(
    selectedOperation.lastInput,
    "other",
    "A nonmatching call should run without waiting"
  );
  Assert.equal(
    await skippedResult,
    "selected",
    "A call with different arguments should proceed"
  );
  Assert.ok(
    !captured,
    "Non-matching calls should leave the capture signal pending"
  );

  const result = selectedOperation.run("target");
  let delivered = false;
  const delivery = result.then(value => {
    delivered = true;

    return value;
  });

  await runController.waitForCapture();
  Assert.equal(
    selectedOperation.lastInput,
    "other",
    "The matching call should pause before running the method"
  );
  Assert.equal(
    await runController.runCapturedCall(),
    "selected",
    "The test should see the original result before release"
  );
  Assert.equal(
    selectedOperation.lastInput,
    "target",
    "Waiting for the result runs the method"
  );
  Assert.equal(
    await selectedOperation.run("target"),
    "selected",
    "A second matching call should proceed while the first result is held"
  );
  await TestUtils.waitForTick();
  Assert.ok(!delivered, "The first result should remain held");

  runController.releaseToCaller();
  Assert.equal(
    await delivery,
    "selected",
    "The original result should reach the caller after release"
  );
});

/**
 * This test case ensures that a predicate can change its argument array
 * without changing the arguments passed to the method.
 */
add_task(async function test_predicate_cannot_rewrite_call_arguments() {
  const operation = new TestOperation();
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run",
    (_, args) => {
      const [input] = args;
      args[0] = "changed by predicate";
      return input === "match";
    }
  );

  const methodResultPromise = runController.runCapturedCall();
  const skippedResult = operation.run("skip", "skipped result");
  Assert.equal(
    operation.lastInput,
    "skip",
    "The skipped call receives its original input"
  );
  Assert.equal(
    await skippedResult,
    "skipped result",
    "The skipped call gets its result"
  );

  const matchingCallPromise = operation.run("match", "matching result");
  Assert.equal(
    await methodResultPromise,
    "matching result",
    "The test receives a result after the matching call runs"
  );
  Assert.equal(
    operation.lastInput,
    "match",
    "The method receives the matching call's input"
  );

  runController.releaseToCaller();
  Assert.equal(
    await matchingCallPromise,
    "matching result",
    "The caller receives the matching call's result"
  );
});

/**
 * This test case ensures that a queued rejection lets nonmatching calls
 * run and rejects the caller's promise for the first matching call.
 */
add_task(async function test_queued_rejection_skips_nonmatching_call() {
  const operation = new TestOperation();
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run",
    (_, [input]) => input === "match"
  );
  const reason = new Error("Matching call rejected");
  runController.rejectCallerPromise(reason);

  Assert.equal(
    await operation.run("skip", "skipped result"),
    "skipped result",
    "The skipped call gets its original result"
  );
  await Assert.rejects(
    operation.run("match"),
    error => error === reason,
    "The captured call's promise gets the queued rejection"
  );
  Assert.equal(operation.lastInput, "skip", "Only the skipped call ran");
  Assert.equal(
    operation.callCount,
    1,
    "The method never ran for the matching call"
  );
});

/**
 * This test case ensures that an invalid predicate leaves the method
 * callable without a stub.
 */
add_task(async function test_invalid_predicate_leaves_method_untouched() {
  const operation = new TestOperation();
  const original = operation.run;

  Assert.throws(
    () => IntegrationTestUtils.controlNextAsyncCall(operation, "run", null),
    /The call predicate must be a function/,
    "Creating a controller with an invalid predicate should throw"
  );
  Assert.strictEqual(operation.run, original, "The method should be unchanged");
  Assert.equal(await operation.run(), "value", "The method should run");
});

/**
 * This test case ensures that a throwing predicate fails the caller and
 * every control operation with the same reason.
 */
add_task(async function test_predicate_failure_reaches_caller_and_control() {
  const reason = new Error("Predicate failed");
  const operation = new TestOperation();
  const original = operation.run;
  const isPredicateFailure = error => error === reason;

  {
    using runController = IntegrationTestUtils.controlNextAsyncCall(
      operation,
      "run",
      () => {
        throw reason;
      }
    );
    const methodResultPromise = runController.runCapturedCall();
    await Assert.rejects(
      operation.run("failed"),
      isPredicateFailure,
      "The caller gets the failure"
    );
    await Assert.rejects(
      runController.waitForCapture(),
      isPredicateFailure,
      "The capture signal gets the failure"
    );

    PromiseTestUtils.ensureDOMPromiseRejectionsProcessed();
    PromiseTestUtils.assertNoUncaughtRejections();

    await Assert.rejects(
      methodResultPromise,
      isPredicateFailure,
      "The result wait gets the predicate failure"
    );
    await Assert.rejects(
      runController.runCapturedCall(),
      isPredicateFailure,
      "A later result wait gets the same failure"
    );
    for (const method of ["releaseToCaller", "rejectCallerPromise"]) {
      Assert.throws(
        () => runController[method](),
        isPredicateFailure,
        `${method} reports the predicate failure`
      );
    }
    runController.restore();
    runController.restore();
    await Assert.rejects(
      runController.waitForCapture(),
      isPredicateFailure,
      "Restoring preserves the predicate failure"
    );
  }

  Assert.equal(operation.callCount, 0, "The failed call never ran");
  Assert.strictEqual(
    operation.run,
    original,
    "Predicate failure restores the method"
  );
  using nextRunController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run"
  );
  const nextResult = operation.run();
  nextRunController.releaseToCaller();
  Assert.equal(await nextResult, "value", "The method can be controlled again");
});

/**
 * This test case ensures that an undefined predicate failure is preserved
 * after restoring the controller.
 */
add_task(async function test_undefined_predicate_failure_survives_restore() {
  const operation = new TestOperation();
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run",
    () => {
      // eslint-disable-next-line no-throw-literal -- Exercise an undefined rejection reason.
      throw undefined;
    }
  );

  const callerPromise = operation.run();
  runController.restore();

  // Assert.rejects() cannot match an undefined reason.
  const expectedRejection = { status: "rejected", reason: undefined };
  Assert.deepEqual(
    await Promise.allSettled([
      callerPromise,
      runController.runCapturedCall(),
      Promise.resolve().then(() => runController.releaseToCaller()),
    ]),
    [expectedRejection, expectedRejection, expectedRejection],
    "The caller and the controller operations report the original reason"
  );
  Assert.equal(operation.callCount, 0, "The failed call never ran");
});

/**
 * This test case ensures that a predicate failure ends a queued rejection
 * and is reported to the caller and subsequent waiters.
 */
add_task(async function test_predicate_failure_discards_queued_rejection() {
  const operation = new TestOperation();
  const failure = new Error("Predicate failed");
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run",
    () => {
      throw failure;
    }
  );
  runController.rejectCallerPromise(new Error("Queued failure"));

  await Assert.rejects(
    operation.run("target"),
    error => error === failure,
    "The caller gets the predicate failure"
  );
  await Assert.rejects(
    runController.runCapturedCall(),
    error => error === failure,
    "Later waits get the predicate failure"
  );
  Assert.equal(operation.callCount, 0, "The method never ran");
});

/**
 * This test case ensures that an invalid predicate result fails
 * the control before another call can match.
 */
add_task(async function test_invalid_predicate_result_removes_stub() {
  const thenable = {
    get then() {
      Assert.ok(false, "The controller should never read then on a thenable");
      return undefined;
    },
  };
  for (const invalidResult of ["yes", null, undefined, thenable]) {
    const operation = new TestOperation();
    using runController = IntegrationTestUtils.controlNextAsyncCall(
      operation,
      "run",
      (_, [input]) => (input === "invalid" ? invalidResult : true)
    );
    const invalidDecision = /The call predicate for run must return a boolean/;

    const invalidCall = operation.run("invalid");
    const followingCall = operation.run("following");

    await Assert.rejects(
      invalidCall,
      invalidDecision,
      "The invalid call should reject"
    );
    await Assert.rejects(
      runController.waitForCapture(),
      invalidDecision,
      "The following call should leave the capture failure intact"
    );
    Assert.equal(await followingCall, "value", "The following call should run");
    Assert.equal(
      operation.lastInput,
      "following",
      "The method should run normally"
    );
  }
});

/**
 * This test case ensures that a rejected promise returned by a predicate
 * fails the call without leaving an unhandled rejection.
 */
add_task(async function test_rejected_predicate_promise_is_invalid() {
  const operation = new TestOperation();
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run",
    () => Promise.reject(new Error("Unexpected predicate rejection"))
  );
  const invalidDecision = /The call predicate for run must return a boolean/;

  await Assert.rejects(
    operation.run(),
    invalidDecision,
    "The caller gets the predicate contract error"
  );
  await Assert.rejects(
    runController.waitForCapture(),
    invalidDecision,
    "The controller gets the predicate contract error"
  );
  Assert.equal(operation.callCount, 0, "The failed call never ran");
});

/**
 * This test case ensures that a failure while observing an invalid predicate
 * promise still disarms the controller and reports the predicate error.
 */
add_task(async function test_predicate_promise_observation_failure() {
  class PredicatePromise extends Promise {
    static get [Symbol.species]() {
      throw new Error("The predicate promise cannot be observed");
    }
  }

  const operation = new TestOperation();
  const originalRun = operation.run;
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run",
    () => PredicatePromise.resolve(true)
  );

  const callerPromise = operation.run();
  const [callerResult, captureWaitResult] = await Promise.allSettled([
    callerPromise,
    runController.waitForCapture(),
  ]);

  Assert.equal(
    callerResult.reason?.name,
    "TypeError",
    "The caller gets a TypeError"
  );
  Assert.equal(
    callerResult.reason.message,
    "The call predicate for run must return a boolean",
    "The caller gets the predicate contract error"
  );
  Assert.strictEqual(
    captureWaitResult.reason,
    callerResult.reason,
    "The controller reports the same failure"
  );
  Assert.strictEqual(operation.run, originalRun, "The method was restored");
  Assert.equal(operation.callCount, 0, "The failed call never ran");
});

/**
 * This test case ensures that a reentrant predicate cannot replace a call
 * already captured by the same control.
 */
add_task(async function test_reentrant_predicate_keeps_first_capture() {
  const operation = new TestOperation();
  let innerResult;
  using runController = IntegrationTestUtils.controlNextAsyncCall(
    operation,
    "run",
    (receiver, [input]) => {
      if (input === "outer") {
        innerResult = receiver.run("inner");
      }
      return true;
    }
  );

  const outerResult = operation.run("outer");
  Assert.equal(operation.lastInput, "outer", "The outer call runs normally");
  Assert.equal(
    await runController.runCapturedCall(),
    "value",
    "The inner call can run"
  );
  Assert.equal(operation.lastInput, "inner", "The inner call was captured");
  runController.releaseToCaller();
  Assert.equal(await innerResult, "value", "The inner caller gets its result");
  Assert.equal(await outerResult, "value", "The outer caller gets its result");
});
