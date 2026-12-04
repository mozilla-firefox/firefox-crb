/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Entry point for the research agent. The /research command calls it with
 * the typed topic. This is a stub for the models team to implement.
 */
export const ResearchAgent = {
  /**
   * Starts researching a topic
   *
   * @param {object} _options
   * @param {string} _options.query - Topic typed after /research, may be empty
   * @param {object} _options.conversation - The ChatConversation the command
   *   was submitted in
   * @param {ChromeWindow} [_options.window] - The browser window
   * @returns {Promise<void>}
   */
  async startResearch(_options) {},
};
