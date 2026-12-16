/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  historyStateLimit: {
    pref: "browser.sessionstore.history_state_limit",
    default: 64 * 1024,
  },
});

/**
 * Serialized history entries mapped to history.state values larger than
 * browser.sessionstore.history_state_limit. Values are either
 * nsIStructuredCloneContainer instances or base64 strings from older session
 * files. Keeping them here lets in-process restores use them without writing
 * them to disk.
 */
const inMemoryStates = new WeakMap();

function moveOversizedStatesToMemory(entries, limit) {
  for (let entry of entries) {
    let encoded = entry?.structuredCloneState;
    if (typeof encoded == "string" && encoded.length * 3 > limit * 4) {
      let padding = encoded.endsWith("==") ? 2 : Number(encoded.endsWith("="));
      if (
        Math.floor((encoded.length * 3) / 4) - padding > limit &&
        Reflect.deleteProperty(entry, "structuredCloneState")
      ) {
        inMemoryStates.set(entry, encoded);
      }
    }
    if (Array.isArray(entry?.children)) {
      moveOversizedStatesToMemory(entry.children, limit);
    }
  }
}

function copyInMemoryStates(original, copy, visited) {
  if (!copy || typeof copy != "object" || visited.has(copy)) {
    return;
  }
  visited.add(copy);
  let state = inMemoryStates.get(original);
  if (state) {
    inMemoryStates.set(copy, state);
  }
  for (let key of Object.keys(copy)) {
    let child = copy[key];
    if (child && typeof child == "object") {
      copyInMemoryStates(original[key], child, visited);
    }
  }
}

/**
 * Keeps history.state values larger than
 * browser.sessionstore.history_state_limit out of the session file while
 * still restoring them within the current process.
 */
export const HistoryStateLimit = Object.freeze({
  /**
   * Passed to SessionHistory.collectFromParent() to encode small states and
   * keep oversized ones in memory, without encoding them.
   *
   * @param {object} entry A serialized history entry with a stateData field.
   */
  serializeState(entry) {
    let { stateData } = entry;
    if (!stateData) {
      return;
    }
    delete entry.stateData;
    if (stateData.serializedNBytes <= lazy.historyStateLimit) {
      entry.structuredCloneState = stateData.getDataAsBase64();
    } else {
      inMemoryStates.set(entry, stateData);
    }
  },

  /**
   * Passed to SessionHistory.restoreFromParent() to restore states kept in
   * memory.
   *
   * @param {object} entry A serialized history entry.
   * @returns {nsIStructuredCloneContainer|null}
   */
  getStateData(entry) {
    let state = inMemoryStates.get(entry);
    if (typeof state == "string" && state) {
      let stateData = Cc[
        "@mozilla.org/docshell/structured-clone-container;1"
      ].createInstance(Ci.nsIStructuredCloneContainer);
      stateData.initFromBase64(state);
      return stateData;
    }
    return state ?? null;
  },

  /**
   * Deep copies session state, including the history states kept in memory.
   *
   * @param {object} state
   * @returns {object}
   */
  cloneState(state) {
    let copy = structuredClone(state);
    if (ChromeUtils.nondeterministicGetWeakMapKeys(inMemoryStates).length) {
      copyInMemoryStates(state, copy, new WeakSet());
    }
    return copy;
  },

  /**
   * Moves oversized encoded states, e.g. from older session files, out of
   * the given entries and into memory.
   *
   * @param {object[]} entries Serialized history entries.
   */
  omitOversizedStatesFromDisk(entries) {
    if (Array.isArray(entries)) {
      moveOversizedStatesToMemory(entries, lazy.historyStateLimit);
    }
  },
});
