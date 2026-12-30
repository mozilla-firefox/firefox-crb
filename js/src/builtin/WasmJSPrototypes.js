/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Wrappers for the functions installed by the wasm configureAll builtin. They
// have a fixed number of formals so that the JITs can call `target` directly.

// Passes `this` as the first argument of `target`.
function MakeConfiguredMethod(target, nargs) {
  switch (nargs) {
    case 0:
      return function() {
        return callContentFunction(target, undefined, this);
      };
    case 1:
      return function(a) {
        return callContentFunction(target, undefined, this, a);
      };
    case 2:
      return function(a, b) {
        return callContentFunction(target, undefined, this, a, b);
      };
    case 3:
      return function(a, b, c) {
        return callContentFunction(target, undefined, this, a, b, c);
      };
    case 4:
      return function(a, b, c, d) {
        return callContentFunction(target, undefined, this, a, b, c, d);
      };
    case 5:
      return function(a, b, c, d, e) {
        return callContentFunction(target, undefined, this, a, b, c, d, e);
      };
    case 6:
      return function(a, b, c, d, e, f) {
        return callContentFunction(target, undefined, this, a, b, c, d, e, f);
      };
    case 7:
      return function(a, b, c, d, e, f, g) {
        return callContentFunction(target, undefined, this, a, b, c, d, e, f, g);
      };
    case 8:
      return function(a, b, c, d, e, f, g, h) {
        return callContentFunction(target, undefined, this, a, b, c, d, e, f, g, h);
      };
  }
  return null;
}

// A primitive result of a construct call is replaced by the new `this`.
function MakeConfiguredConstructor(target, nargs) {
  switch (nargs) {
    case 0:
      return function() {
        return callContentFunction(target, undefined);
      };
    case 1:
      return function(a) {
        return callContentFunction(target, undefined, a);
      };
    case 2:
      return function(a, b) {
        return callContentFunction(target, undefined, a, b);
      };
    case 3:
      return function(a, b, c) {
        return callContentFunction(target, undefined, a, b, c);
      };
    case 4:
      return function(a, b, c, d) {
        return callContentFunction(target, undefined, a, b, c, d);
      };
    case 5:
      return function(a, b, c, d, e) {
        return callContentFunction(target, undefined, a, b, c, d, e);
      };
    case 6:
      return function(a, b, c, d, e, f) {
        return callContentFunction(target, undefined, a, b, c, d, e, f);
      };
    case 7:
      return function(a, b, c, d, e, f, g) {
        return callContentFunction(target, undefined, a, b, c, d, e, f, g);
      };
    case 8:
      return function(a, b, c, d, e, f, g, h) {
        return callContentFunction(target, undefined, a, b, c, d, e, f, g, h);
      };
  }
  return null;
}
