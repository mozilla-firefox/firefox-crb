/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

// ------------------------------------------------------------------------------
// Requirements
// ------------------------------------------------------------------------------

import rule from "../lib/rules/no-arbitrary-setTimeout.mjs";
import { RuleTester } from "eslint";

const ruleTester = new RuleTester();

// ------------------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------------------

function wrapCode(code, filename = "xpcshell/test_foo.js") {
  return { code, filename };
}

function invalidCode(code) {
  let obj = wrapCode(code);
  obj.errors = [{ messageId: "listenForEvents" }];
  return obj;
}

ruleTester.run("no-arbitrary-setTimeout", rule, {
  valid: [
    wrapCode("setTimeout(function() {}, 0);"),
    wrapCode("setTimeout(function() {});"),
    wrapCode("setTimeout(function() {}, 10);", "test_foo.js"),
    wrapCode("content.setTimeout(resolve, 0);"),
    wrapCode("content.setTimeout(resolve);"),
    wrapCode("content.setTimeout(resolve, 10);", "test_foo.js"),
    wrapCode("content.clearTimeout(timer, 10);"),
    wrapCode("transport.setTimeout(Ci.nsISocketTransport.TIMEOUT_CONNECT, 1);"),
  ],
  invalid: [
    invalidCode("setTimeout(function() {}, 10);"),
    invalidCode("setTimeout(function() {}, timeout);"),
    invalidCode("window.setTimeout(resolve, 10);"),
    invalidCode("content.setTimeout(resolve, 10);"),
    invalidCode("content.setTimeout(this.resolve, delay);"),
    invalidCode("content.window.setTimeout(resolve, 10);"),
    invalidCode("win.setTimeout(resolve, 10);"),
    invalidCode("win.setTimeout(this.TIMEOUT_HANDLER, 10);"),
    invalidCode("win?.setTimeout(resolve, 10);"),
    invalidCode("browser.contentWindow.setTimeout(resolve, 10);"),
    invalidCode("lazy.setTimeout(resolve, 10);"),
  ],
});
