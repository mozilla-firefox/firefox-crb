/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

module.exports = {
  attachRefToWebConsoleUI: () => {},
  emitForTests: () => {},
  onViewSourceInDebugger: () => {},
  onViewSourceInStyleEditor: () => {},
  openNetworkPanel: () => {},
  resendNetworkRequest: () => {},
  sourceMapURLService: {
    subscribeByURL: () => {
      return () => {};
    },
    subscribeByID: () => {
      return () => {};
    },
    subscribeByLocation: () => {
      return () => {};
    },
  },
  openLink: () => {},
  createElement: tagName => document.createElement(tagName),
};
