/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * The origin of this IDL file is
 * https://w3c.github.io/gamepad/#gamepadhapticactuator-interface
 */

enum GamepadHapticActuatorType {
  "vibration"
};

enum GamepadHapticEffectType {
  // TODO(bug 2049436): add "trigger-rumble" once a backend supports it.
  "dual-rumble"
};

enum GamepadHapticsResult {
  "complete",
  "preempted"
};

dictionary GamepadEffectParameters {
  unsigned long long duration = 0;
  unsigned long long startDelay = 0;
  double strongMagnitude = 0.0;
  double weakMagnitude = 0.0;
  // TODO(bug 2049436): the spec also defines leftTrigger and rightTrigger for
  // "trigger-rumble".
};

[Pref="dom.gamepad.haptic_actuators.enabled",
 Exposed=Window]
interface GamepadHapticActuator
{
  readonly attribute GamepadHapticActuatorType type;
  // Not [Constant]: SetSupportedEffects() can rebuild this list after
  // construction (see GamepadHapticActuator.h), so the cache must stay
  // clearable.
  [Pure, Cached, Frozen, Pref="dom.gamepad.haptic_feedback.enabled"]
  readonly attribute sequence<GamepadHapticEffectType> effects;
  // TODO(bug 2057961): remove once use-counter telemetry shows negligible use.
  [Throws, NewObject, Deprecated=GamepadHapticActuatorPulse]
  Promise<boolean> pulse(double value, double duration);
  [NewObject, Pref="dom.gamepad.haptic_feedback.enabled"]
  Promise<GamepadHapticsResult> playEffect(
      GamepadHapticEffectType type,
      optional GamepadEffectParameters params = {});
  [NewObject, Pref="dom.gamepad.haptic_feedback.enabled"]
  Promise<GamepadHapticsResult> reset();
};
