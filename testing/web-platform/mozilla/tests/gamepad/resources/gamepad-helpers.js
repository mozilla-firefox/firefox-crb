'use strict';

// Helpers for driving Gecko's internal virtual-gamepad test backend
// (GamepadServiceTest, gated on the dom.gamepad.test.enabled pref set by
// __dir__.ini) from testharness.js tests.
//
// Virtual gamepads aren't known to any platform backend, so haptic effects on
// them resolve "complete" immediately.  These tests only cover the
// content-side logic (validation, preemption, etc.), not any backend.

function gamepadTestService() {
  return navigator.requestGamepadServiceTest();
}

// Adds a virtual gamepad and waits for its "gamepadconnected" event, which
// per spec only fires after some input on the device (simulated here with a
// button press/release). Returns {index, gamepad, remove}; remove() is also
// registered as a test cleanup, but is safe to call directly and only once.
async function addVirtualGamepad(t, service, {
  id = 'virtual gamepad',
  mapping = service.standardMapping,
  hand = service.noHand,
  numButtons = 4,
  numAxes = 2,
  numHaptics = 0,
  numLightIndicator = 0,
  numTouchEvents = 0,
  supportedHapticEffects = [],
} = {}) {
  // Gamepad monitoring only starts once the window has a gamepadconnected/
  // gamepaddisconnected listener; addGamepad()'s IPC round trip is deferred
  // (forever, if no listener ever shows up) until then. The listener must be
  // registered before addGamepad()'s promise is awaited.
  const eventWatcher = new EventWatcher(t, window, 'gamepadconnected');
  const connected = eventWatcher.wait_for('gamepadconnected');

  const index = await service.addGamepad(
      id, mapping, hand, numButtons, numAxes, numHaptics, numLightIndicator,
      numTouchEvents, supportedHapticEffects);

  let removed = false;
  const remove = async () => {
    if (removed) {
      return;
    }
    removed = true;
    await service.removeGamepad(index);
  };
  t.add_cleanup(remove);

  await service.newButtonEvent(index, 0, true, true);
  await service.newButtonEvent(index, 0, false, false);
  const event = await connected;

  return {index, gamepad: event.gamepad, remove};
}

// Gamepad state (e.g. the array returned by navigator.getGamepads()) can lag
// slightly behind the events that announce a change, since it's synced on
// its own schedule. Polls predicate() until it returns true or timeout
// elapses.
async function pollUntil(t, predicate, {timeout = 2000, interval = 15} = {}) {
  const deadline = performance.now() + timeout;
  while (!predicate()) {
    if (performance.now() >= deadline) {
      assert_true(false, 'condition was not met within ' + timeout + 'ms');
    }
    await new Promise(resolve => t.step_timeout(resolve, interval));
  }
}
