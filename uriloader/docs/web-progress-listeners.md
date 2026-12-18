# Keeping web progress listeners alive

`nsIWebProgress.addProgressListener()` only keeps a weak reference to its
listener. This applies to `browser.addProgressListener()`,
`browsingContext.webProgress`, a docshell's `nsIWebProgress`, and a
`browser-status-filter` added to any of them. `gBrowser.addProgressListener()`
and `gBrowser.addTabsProgressListener()` are not affected: they keep their own
strong references.

A listener referenced only by a local variable, by its promise's `resolve`
(directly or as an expando such as `resolve.listener = listener`), or by the
status filter it is attached to can be garbage collected before its
notification arrives. The code waiting for that notification then never
resumes, which in tests usually shows up as an intermittent timeout.

For a `<browser>` in a tabbrowser, prefer the
[tabbrowser progress listener APIs](/browser/components/tabbrowser/docs/progress-listeners.md)
(`gBrowser.addProgressListener()` for the selected tab,
`gBrowser.addTabsProgressListener()` for all tabs), which hold their listeners
strongly. In tests, prefer the `BrowserTestUtils` helpers, which are not
affected by this: `waitForLocationChange()`, `browserLoaded()`,
`browserStopped()` and `waitForBrowserStateChange()`.

Otherwise (a windowless or chrome `<browser>`, a docshell, an iframe's
browsing context), keep a strong reference until the listener is removed. When
a `browser-status-filter` sits between the web progress and the listener, keep
the filter instead: it holds the listener strongly. For example, with a
module-level `Set`:

```js
// Web progress only holds weak references to its listeners, so this keeps
// them alive until they are removed.
const gProgressListeners = new Set();

function waitForLocationChange(browser) {
  return new Promise(resolve => {
    let listener = {
      onLocationChange() {
        browser.removeProgressListener(listener);
        gProgressListeners.delete(listener);
        resolve();
      },
      QueryInterface: ChromeUtils.generateQI([
        "nsIWebProgressListener",
        "nsISupportsWeakReference",
      ]),
    };
    gProgressListeners.add(listener);
    browser.addProgressListener(listener, Ci.nsIWebProgress.NOTIFY_LOCATION);
  });
}
```

To check that a listener is kept alive, call `Cu.forceGC()` and `Cu.forceCC()`
after adding it, at a point where it is not on the stack, and verify the
notification still arrives.

When reviewing, flag a new `addProgressListener()` call on a web progress or
`<browser>` whose listener nothing holds strongly until its last expected
notification, and one that could use the tabbrowser APIs or a `BrowserTestUtils`
helper instead.
