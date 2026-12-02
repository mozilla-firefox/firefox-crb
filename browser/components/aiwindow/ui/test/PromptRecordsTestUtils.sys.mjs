/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { sinon } from "resource://testing-common/Sinon.sys.mjs";
import { getRemoteClient } from "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs";

/**
 * Records, or a function that returns them for each read.
 *
 * @typedef {object[] | ((...args: any[]) => Promise<object[]> | object[])} PromptRecords
 */

/**
 * Holds the `get` stub while records are served, apart from sinon's default
 * sandbox so that a test's `sinon.restore()` leaves it alone.
 */
const gSandbox = sinon.createSandbox();

/** @type {sinon.SinonStub|null} */
let gGet = null;

const CUSTOM_PROMPTS_PREF = "browser.smartwindow.customPrompts";

/**
 * Serves the Smart Window prompts Remote Settings collection from test
 * records, so the real prompt loading and model lookup run on them. Each change
 * emits the client's sync event, which drops the cached records and models as
 * a real sync does.
 */
export const PromptRecordsTestUtils = {
  /**
   * Serves `records` until `restore()`, replacing any records served before.
   *
   * @param {PromptRecords} records
   * @returns {Promise<sinon.SinonStub>} The stubbed client `get`.
   */
  async serve(records) {
    gGet ??= gSandbox.stub(getRemoteClient(), "get");
    gGet.resetBehavior();
    if (typeof records == "function") {
      gGet.callsFake(async (...args) => records(...args));
    } else {
      gGet.resolves(records);
    }
    await this.sync();
    return gGet;
  },

  /**
   * Drops the cached records and models after a test changes what the served
   * records contain, or what the model prefs select.
   */
  async sync() {
    await getRemoteClient().emit("sync", {
      data: { current: [], created: [], updated: [], deleted: [] },
    });
  },

  /**
   * Makes `loadPrompt()` return these prompts through the custom prompts pref,
   * which it reads before the records, until `restore()`.
   *
   * @param {{[feature: string]: string}} prompts - Prompt text by feature.
   */
  setCustomPrompts(prompts) {
    Services.prefs.setStringPref(CUSTOM_PROMPTS_PREF, JSON.stringify(prompts));
  },

  /**
   * Serves the real records and prompts again.
   */
  async restore() {
    Services.prefs.clearUserPref(CUSTOM_PROMPTS_PREF);
    gSandbox.restore();
    gGet = null;
    await this.sync();
  },
};
