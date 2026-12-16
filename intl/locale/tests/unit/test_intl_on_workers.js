function run_test() {
  do_load_manifest("data/chrome.manifest");

  if (typeof Intl !== "object") {
    dump("Intl not enabled, skipping test\n");
    equal(true, true);
    return;
  }

  let sbLocale = Cu.evalInSandbox(
    "new Intl.NumberFormat().resolvedOptions().locale",
    Cu.Sandbox(null)
  );
  let testWorker = new Worker(
    "chrome://locale/content/intl_on_workers.worker.js"
  );
  testWorker.onmessage = function (e) {
    try {
      let workerLocale = e.data;
      equal(sbLocale, workerLocale, "Worker should have default Intl locale.");
    } finally {
      do_test_finished();
    }
  };

  do_test_pending();
  testWorker.postMessage("go!");
}
