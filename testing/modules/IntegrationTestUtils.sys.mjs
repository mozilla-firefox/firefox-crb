/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

/** @import { AsyncCallControllerFor, AsyncMethodName, AsyncMethod, CallPredicate } from "resource://testing-common/AsyncCallController.sys.mjs" */

const lazy = XPCOMUtils.declareLazy({
  controlNextAsyncCall: "resource://testing-common/AsyncCallController.sys.mjs",
});

/**
 * Test utilities for exercising integrations with production code.
 */
export class IntegrationTestUtils {
  /**
   * Creates a controller for the next matching call to a promise-returning method.
   *
   * See :doc:`Controlling asynchronous calls </testing/controlling-async-calls>`
   * for a walkthrough and examples.
   *
   * @template {object} Owner
   * @template {AsyncMethodName<Owner>} MethodName
   * @param {Owner} owner - The object on which to control the method.
   * @param {MethodName} methodName - The name of the method to control.
   * @param {CallPredicate<Parameters<AsyncMethod<Owner, MethodName>>>} [predicate]
   *   Determines whether a call matches. Omit to capture the next call unconditionally.
   * @returns {AsyncCallControllerFor<Owner, MethodName>} The controller for the selected method.
   */
  static controlNextAsyncCall(owner, methodName, predicate) {
    return lazy.controlNextAsyncCall(owner, methodName, predicate);
  }
}
