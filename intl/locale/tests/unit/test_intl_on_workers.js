const WORKER_URL = "chrome://locale/content/intl_on_workers.worker.js";

function getWorkerLocale(WorkerClass) {
  return new Promise(resolve => {
    const worker = new WorkerClass(WORKER_URL);
    worker.onmessage = e => {
      worker.terminate();
      resolve(e.data);
    };
    worker.postMessage("go!");
  });
}

function getSandboxLocale() {
  return Cu.evalInSandbox(
    "new Intl.NumberFormat().resolvedOptions().locale",
    Cu.Sandbox(null)
  );
}

add_setup(() => {
  do_load_manifest("data/chrome.manifest");
});

add_task(async function test_worker_default_locale() {
  if (typeof Intl !== "object") {
    info("Intl not enabled, skipping test");
    return;
  }

  equal(
    await getWorkerLocale(Worker),
    getSandboxLocale(),
    "Worker should have default Intl locale."
  );
});

add_task(async function test_chrome_worker_follows_web_locales() {
  if (typeof Intl !== "object") {
    info("Intl not enabled, skipping test");
    return;
  }

  equal(
    await getWorkerLocale(ChromeWorker),
    getSandboxLocale(),
    "ChromeWorker should have default Intl locale."
  );

  Services.prefs.setCharPref("intl.accept_languages", "de");

  equal(getSandboxLocale(), "de", "Default locale follows accept-languages.");
  equal(
    await getWorkerLocale(ChromeWorker),
    "de",
    "ChromeWorker should follow the web content locale."
  );
  equal(
    await getWorkerLocale(Worker),
    "de",
    "Worker should follow the web content locale."
  );
});
