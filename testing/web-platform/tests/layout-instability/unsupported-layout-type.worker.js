importScripts('/resources/testharness.js');

test(() => {
  assert_false(PerformanceObserver.supportedEntryTypes.includes('layout-shift'));
}, 'Layout shift entries are not supported in workers');

test(() => {
  const observer = new PerformanceObserver(() => {});
  observer.observe({type: 'layout-shift', buffered: true});
  assert_array_equals(observer.takeRecords(), []);
  observer.disconnect();
}, 'Observing layout shifts in a worker is ignored');

done();
