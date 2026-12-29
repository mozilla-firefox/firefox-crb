/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const URLS = [
  "https://example.com/browser/browser/components/tests/browser/head.js?1",
  "https://example.org/browser/browser/components/tests/browser/head.js?2",
];

function waitForDocumentLoads() {
  return new Promise(resolve => {
    let results = new Map();
    let observer = subject => {
      let channel = subject.QueryInterface(Ci.nsIHttpChannel);
      let url = channel.URI.spec;
      if (
        !URLS.includes(url) ||
        channel.loadInfo.externalContentPolicyType !=
          Ci.nsIContentPolicy.TYPE_DOCUMENT
      ) {
        return;
      }
      results.set(url, channel.loadInfo.loadTriggeredFromExternal);
      if (results.size == URLS.length) {
        Services.obs.removeObserver(observer, "http-on-modify-request");
        resolve(results);
      }
    };
    Services.obs.addObserver(observer, "http-on-modify-request");
  });
}

async function checkNewWindow(openFn, expectedFromExternal) {
  let loadsPromise = waitForDocumentLoads();
  let winPromise = BrowserTestUtils.waitForNewWindow();
  openFn();
  let win = await winPromise;
  let loads = await loadsPromise;
  for (let url of URLS) {
    is(
      loads.get(url),
      expectedFromExternal,
      `loadTriggeredFromExternal for ${url}`
    );
  }
  is(win.gBrowser.tabs.length, URLS.length, "All URLs opened in tabs");
  await BrowserTestUtils.closeWindow(win);
}

add_task(async function test_internal_array_not_from_external() {
  await checkNewWindow(() => {
    let args = Cc["@mozilla.org/array;1"].createInstance(Ci.nsIMutableArray);
    let urls = Cc["@mozilla.org/array;1"].createInstance(Ci.nsIMutableArray);
    for (let url of URLS) {
      let str = Cc["@mozilla.org/supports-string;1"].createInstance(
        Ci.nsISupportsString
      );
      str.data = url;
      urls.appendElement(str);
    }
    args.appendElement(urls);
    Services.ww.openWindow(
      null,
      AppConstants.BROWSER_CHROME_URL,
      null,
      "chrome,dialog=no,all",
      args
    );
  }, false);
});

add_task(async function test_command_line_array_from_external() {
  await checkNewWindow(() => {
    let cmdLine = Cu.createCommandLine(
      URLS,
      null,
      Ci.nsICommandLine.STATE_REMOTE_AUTO
    );
    Cc["@mozilla.org/browser/final-clh;1"]
      .getService(Ci.nsICommandLineHandler)
      .handle(cmdLine);
  }, true);
});
