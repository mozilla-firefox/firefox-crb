/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// mostly derived from the Allegro source code at:
// http://alleg.svn.sourceforge.net/viewvc/alleg/allegro/branches/4.9/src/macosx/hidjoy.m?revision=13760&view=markup

#include <CoreFoundation/CoreFoundation.h>
#include <CoreHaptics/CoreHaptics.h>
#include <GameController/GameController.h>
#include <IOKit/hid/IOHIDBase.h>
#include <IOKit/hid/IOHIDKeys.h>
#include <IOKit/hid/IOHIDManager.h>

#include <algorithm>

#include "CFTypeRefPtr.h"
#include "mozilla/Atomics.h"
#include "mozilla/Logging.h"
#include "mozilla/Maybe.h"
#include "mozilla/Mutex.h"
#include "mozilla/Sprintf.h"
#include "mozilla/StaticMutex.h"
#include "mozilla/StaticPrefs_dom.h"
#include "mozilla/Tainting.h"
#include "mozilla/TimeStamp.h"
#include "mozilla/UniquePtr.h"
#include "mozilla/dom/GamepadHandle.h"
#include "mozilla/dom/GamepadMonitoring.h"
#include "mozilla/dom/GamepadPlatformService.h"
#include "mozilla/dom/GamepadRemapping.h"
#include "mozilla/ipc/BackgroundParent.h"
#include "nsComponentManagerUtils.h"
#include "nsPrintfCString.h"
#include "nsString.h"
#include "nsThreadUtils.h"

namespace {

using namespace mozilla;
using namespace mozilla::dom;
class DarwinGamepadService;

DarwinGamepadService* gService = nullptr;

// Enable with MOZ_LOG="MacGamepad:4"; :5 adds per-input-report output.
static mozilla::LazyLogModule gMacGamepadLog("MacGamepad");
#define HLOG(...) \
  MOZ_LOG(gMacGamepadLog, mozilla::LogLevel::Debug, (__VA_ARGS__))

struct Button {
  int id;
  bool analog;
  IOHIDElementRef element;
  CFIndex min;
  CFIndex max;
  bool pressed;

  Button(int aId, IOHIDElementRef aElement, CFIndex aMin, CFIndex aMax)
      : id(aId),
        analog((aMax - aMin) > 1),
        element(aElement),
        min(aMin),
        max(aMax),
        pressed(false) {}
};

struct Axis {
  int id;
  IOHIDElementRef element;
  uint32_t usagePage;
  uint32_t usage;
  CFIndex min;
  CFIndex max;
  double value;
};

// These values can be found in the USB HID Usage Tables:
// http://www.usb.org/developers/hidpage
const unsigned kDesktopUsagePage = 0x01;
const unsigned kSimUsagePage = 0x02;
const unsigned kAcceleratorUsage = 0xC4;
const unsigned kBrakeUsage = 0xC5;
const unsigned kJoystickUsage = 0x04;
const unsigned kGamepadUsage = 0x05;
const unsigned kAxisUsageMin = 0x30;
const unsigned kAxisUsageMax = 0x35;
const unsigned kDpadUsage = 0x39;
const unsigned kButtonUsagePage = 0x09;
const unsigned kConsumerPage = 0x0C;
const unsigned kHomeUsage = 0x223;
const unsigned kBackUsage = 0x224;

// Upper bound for one blocking pass of the monitor thread's run loop. IOKit
// wakes the loop as soon as it posts an event, so this only bounds how long a
// stop request that raced with entering the loop can be delayed.
const CFTimeInterval kDarwinGamepadRunLoopTimeout = 1.0;

// GameController input path (Xbox One/Series and Switch Pro). The Xbox pads'
// IOKit HID support is incomplete and varies with the macOS version and
// controller firmware, and macOS 13+ takes over Switch Pro controllers, so we
// read the normalized GCExtendedGamepad profile instead. The profile already
// matches the W3C "standard" layout, so these pads are added with
// GamepadMappingType::Standard and fed directly (no GamepadRemapper).
//
// Chrome polls every data fetcher (including its GameController fetcher) at a
// fixed ~4ms/250Hz from a dedicated polling thread; it does not use an
// event-driven path for input. We poll on the existing gamepad monitor thread
// from a dedicated short-interval timer (8ms) so Xbox input latency is close to
// Chrome's.  The timer is a CFRunLoopTimer on the monitor thread's run loop, so
// it fires while that loop is blocked waiting for IOKit input.  It only runs
// while a GameController controller may need reading: it's started at startup
// and whenever GCControllerDidConnectNotification fires, and stops itself once
// no Xbox controller is being tracked.
//
// ALTERNATIVE (option #2, not implemented): drive input from
// GCExtendedGamepad.valueChangedHandler instead of polling. That is
// event-driven (lower latency than any fixed poll) but the handler fires on the
// GCController's handlerQueue (the main queue by default), whereas
// GamepadPlatformService's NewButtonEvent/NewAxisMoveEvent assert
// !NS_IsMainThread(). Each change would therefore have to be marshalled to the
// monitor thread (a runnable per input event), trading poll overhead for
// per-event dispatch overhead. Worth revisiting if 8ms polling proves too
// coarse or too costly.
const uint32_t kGameControllerPollInterval = 8;
// How long a newly reported GameController pad waits for its IOKit HID device
// before it is added without a vendor/product id; see PollGameControllers.
const uint32_t kGameControllerHIDWaitMs = 250;
// How long a deferred HID device waits for GameController to claim it before
// the IOKit path adds it.
const uint32_t kGameControllerClaimWaitMs = 1000;

// W3C "standard" gamepad layout sizes and button indices.
const uint32_t kStandardNumButtons = 17;
const uint32_t kStandardNumAxes = 4;
enum StandardButton {
  kButtonA = 0,
  kButtonB,
  kButtonX,
  kButtonY,
  kButtonLeftShoulder,
  kButtonRightShoulder,
  kButtonLeftTrigger,
  kButtonRightTrigger,
  kButtonBack,
  kButtonStart,
  kButtonLeftThumb,
  kButtonRightThumb,
  kButtonDpadUp,
  kButtonDpadDown,
  kButtonDpadLeft,
  kButtonDpadRight,
  kButtonGuide,
  // Past the standard layout: the Switch Pro controller's Capture button, at
  // the index SwitchProRemapper uses on the IOKit path.
  kButtonCapture,
};
const uint32_t kMaxGCNumButtons = kButtonCapture + 1;

// Lets the main-thread GCController connect observer wake the monitor thread
// to start the GameController poll and enable haptics on gamepads whose
// GCController wasn't known when they were added.  The source is registered on
// the monitor thread's run loop by StartupInternal and invalidated before the
// service is destroyed.
static StaticMutex sGCWakeMutex;
static CFRunLoopRef sGCWakeRunLoop MOZ_GUARDED_BY(sGCWakeMutex) = nullptr;
static CFRunLoopSourceRef sGCWakeSource MOZ_GUARDED_BY(sGCWakeMutex) = nullptr;

// Any thread.
static void WakeGameControllerPoll() {
  StaticMutexAutoLock lock(sGCWakeMutex);
  if (sGCWakeSource) {
    CFRunLoopSourceSignal(sGCWakeSource);
    CFRunLoopWakeUp(sGCWakeRunLoop);
  }
}

// Whether to route Xbox controllers through the GameController framework.
// Gated on the pref and macOS 11.3, the first version whose GameController
// supports the Series X|S, Elite 2 and Adaptive controllers.
static bool UseGameController() {
  if (@available(macOS 11.3, *)) {
    return StaticPrefs::dom_gamepad_macos_use_game_controller_AtStartup();
  }
  return false;
}

// HID devices that GameController may also report as an "Xbox One" or Switch
// Pro controller (see PollGameControllers).  The set isn't fixed: it includes
// third-party pads using Microsoft's vendor and product ids (e.g. the 8BitDo
// Pro 2 in X-input mode reports itself as an Xbox 360 controller) and varies
// with the macOS version, so DeviceAdded holds every such device back until
// GameController claims it or kGameControllerClaimWaitMs runs out.
static bool ShouldDeferToGameController(unsigned int aVendorId,
                                        unsigned int aProductId) {
  if (aVendorId == 0x045e) {
    return true;
  }
  if (@available(macOS 13.0, *)) {
    return static_cast<GamepadId>((aVendorId << 16) | aProductId) ==
           GamepadId::kNintendoProduct2009;
  }
  return false;
}

// Xbox One/Series controllers.  The GCProductCategoryXboxOne constant is
// macOS 12+, so compare the literal string (as Chrome does) to keep the Xbox
// path working on macOS 11.
API_AVAILABLE(macos(11.0))
static bool IsXboxController(GCController* aController) {
  return [aController.productCategory isEqualToString:@"Xbox One"];
}

// Switch Pro controllers, which GameController supports from macOS 13.  The
// SDK has no constant for their product category.
API_AVAILABLE(macos(11.0))
static bool IsSwitchProController(GCController* aController) {
  if (@available(macOS 13.0, *)) {
    return
        [aController.productCategory isEqualToString:@"Switch Pro Controller"];
  }
  return false;
}

// Controllers read through GameController.
API_AVAILABLE(macos(11.0))
static bool IsGameControllerPathController(GCController* aController) {
  return IsXboxController(aController) || IsSwitchProController(aController);
}

// The Switch Pro controller's Capture button, which GameController reports as
// its Share button.
API_AVAILABLE(macos(11.0))
static GCControllerButtonInput* CaptureButton(GCController* aController) {
  if (@available(macOS 13.0, *)) {
    if (IsSwitchProController(aController)) {
      return aController.physicalInputProfile.buttons[GCInputButtonShare];
    }
  }
  return nil;
}

// macOS haptics.  Gamepads read through GameController, and IOKit-path
// gamepads with a GCController of the same name, are rumbled through
// GCDeviceHaptics and Core Haptics; USB DualShock 4 and DualSense controllers
// through HID output reports.  All of it lives on the monitor thread with the
// rest of the gamepad state (Core Haptics is thread-safe, and
// PollGameControllers already reads GameController there): the PBackground
// hooks queue commands for it (see QueueHapticCommand), and GameController's
// connect notification, which arrives on the main thread, wakes the monitor
// thread to pick up newly connected controllers.  This file is NOT built with
// ARC, so ObjC objects are retained/released manually.

enum HapticLocality {
  kHapticLeftHandle,
  kHapticRightHandle,
  kHapticLeftTrigger,
  kHapticRightTrigger,
  kHapticLocalityCount
};

// One playing effect on a gamepad.  Holds retained Core Haptics players,
// stopped and released in the destructor.
struct ActiveHaptic {
  uint64_t mToken = 0;
  id<CHHapticPatternPlayer> mPlayers[kHapticLocalityCount] = {};
  CFRunLoopTimerRef mTimer = nullptr;
  // HID output-report rumble.  mHIDRumbling is set once the motors were turned
  // on, so the destructor turns them off.  With a start delay, the timer first
  // fires to turn them on (mStartPending) and is then re-armed for the
  // duration.
  CFTypeRefPtr<IOHIDDeviceRef> mHIDDevice;
  RefPtr<GamepadRemapper> mRemapper;
  bool mHIDRumbling = false;
  bool mStartPending = false;
  double mStrong = 0.0;
  double mWeak = 0.0;
  uint32_t mDurationMs = 0;

  ~ActiveHaptic();
};

// Haptics state for one added gamepad.
struct HapticDevice {
  GamepadHandle mHandle;
  nsCString mName;
  // Supported-effects bitmask (GamepadHapticEffectTypeBit).  Zero until a
  // haptics-capable GCController is found for it.
  uint32_t mSupportedEffects = 0;
  // The GCController a GameController-path gamepad was added for (retained by
  // its GCGamepad), so effects reach that controller even when another one has
  // the same name.  Nil for IOKit-path gamepads, which can only be matched by
  // name.
  GCController* mGCController = nil;
  // Set for USB controllers rumbled directly through HID output reports (see
  // GamepadRemapper::GetRumbleReport) instead of through a GCController.
  CFTypeRefPtr<IOHIDDeviceRef> mHIDDevice;
  RefPtr<GamepadRemapper> mRemapper;
  // Engines created for mEngineController, kept for later effects.  Retained.
  GCController* mEngineController = nil;
  CHHapticEngine* mEngines[kHapticLocalityCount] = {};
  UniquePtr<ActiveHaptic> mActive;

  void ReleaseEngines();
  ~HapticDevice();
};

// The effects mask for aController, or 0 if it has no haptics.
API_AVAILABLE(macos(11.0))
static uint32_t HapticEffectsFor(GCController* aController) {
  if (!aController || !aController.haptics) {
    return 0;
  }
  uint32_t effects =
      GamepadHapticEffectTypeBit(GamepadHapticEffectType::Dual_rumble);
  NSSet* locs = aController.haptics.supportedLocalities;
  if ([locs containsObject:GCHapticsLocalityLeftTrigger] &&
      [locs containsObject:GCHapticsLocalityRightTrigger]) {
    effects |=
        GamepadHapticEffectTypeBit(GamepadHapticEffectType::Trigger_rumble);
  }
  return effects;
}

// The connected haptics-capable GCController whose vendorName is aName, or nil
// if several match: an IOKit-path gamepad can only be matched by name, so there
// would be no telling which one it is.
API_AVAILABLE(macos(11.0))
static GCController* FindGCControllerByName(const nsACString& aName) {
  GCController* match = nil;
  for (GCController* controller in [GCController controllers]) {
    if (!controller.haptics || !controller.vendorName ||
        !aName.Equals(nsDependentCString([controller.vendorName UTF8String]))) {
      continue;
    }
    if (match) {
      return nil;
    }
    match = controller;
  }
  return match;
}

// A playEffect() (mEffect set) or reset() (mEffect empty) request, queued by
// the PBackground thread for the monitor thread.
struct HapticCommand {
  GamepadHandle mHandle;
  uint32_t mHapticIndex;
  Maybe<GamepadHapticEffect> mEffect;
  uint64_t mToken;
};

// IOKit can't unregister a device's input report callback: the null callback
// passed to unregister changes the registration's hash, so it's never found.
// Even if it were, IOKit would keep writing the device's reports into the last
// buffer registered.  So every device is registered with this one context,
// which the callback doesn't use, and a gamepad that goes away while its device
// is still connected (see PollGameControllers) points the device's reports at
// sDiscardedReport rather than at a buffer that may be freed.
static uint8_t sInputReportContext;
static uint8_t sDiscardedReport[64];

// Over Bluetooth, DualShock 4 and DualSense controllers switch from their basic
// input report to an extended one once they get an extended output report,
// which the GameController haptics send.  Their descriptors don't describe the
// extended report's fields, so IOKit stops updating the elements and the report
// is parsed by hand.  It carries the fields of the USB input report, shifted
// by mOffset bytes.  mTriggers and mButtons index the USB report.
struct PlayStationBluetoothReport {
  uint8_t mReportId;
  uint8_t mOffset;
  uint8_t mTriggers;
  uint8_t mButtons;
};
constexpr PlayStationBluetoothReport kDualshock4BluetoothReport = {0x11, 2, 8,
                                                                   5};
constexpr PlayStationBluetoothReport kDualSenseBluetoothReport = {0x31, 1, 5,
                                                                  8};
// Long enough for the last button byte of either USB report layout.
constexpr CFIndex kPlayStationMinReportLength = 11;
// Bounds the device-reported input report size used for these controllers.
constexpr uint32_t kPlayStationMaxReportLength = 1024;
// The USB input report, and the short Bluetooth one, which has no touch data.
constexpr uint8_t kPlayStationBasicReportId = 0x01;

static const PlayStationBluetoothReport* GetPlayStationBluetoothReport(
    unsigned int aVendorId, unsigned int aProductId) {
  switch (static_cast<GamepadId>((aVendorId << 16) | aProductId)) {
    case GamepadId::kSonyProduct05c4:
    case GamepadId::kSonyProduct09cc:
      return &kDualshock4BluetoothReport;
    case GamepadId::kSonyProduct0ce6:
    case GamepadId::kSonyProduct0df2:
      return &kDualSenseBluetoothReport;
    default:
      return nullptr;
  }
}

class Gamepad {
 private:
  IOHIDDeviceRef mDevice;
  nsTArray<Button> buttons;
  nsTArray<Axis> axes;

 public:
  Gamepad() : mDevice(nullptr) {}

  bool operator==(IOHIDDeviceRef device) const { return mDevice == device; }
  bool empty() const { return mDevice == nullptr; }
  IOHIDDeviceRef Device() const { return mDevice; }
  void clear() {
    mDevice = nullptr;
    buttons.Clear();
    axes.Clear();
    mHandle = GamepadHandle{};
    mBluetoothReport = nullptr;
  }
  bool init(IOHIDDeviceRef device, bool defaultRemapper);
  void ReportChanged(uint8_t* report, CFIndex report_length);
  void ParsePlayStationReport(const uint8_t* aReport);

  size_t numButtons() { return buttons.Length(); }
  size_t numAxes() { return axes.Length(); }

  Button* lookupButton(IOHIDElementRef element) {
    for (unsigned i = 0; i < buttons.Length(); i++) {
      if (buttons[i].element == element) return &buttons[i];
    }
    return nullptr;
  }

  Axis* lookupAxis(IOHIDElementRef element) {
    for (unsigned i = 0; i < axes.Length(); i++) {
      if (axes[i].element == element) return &axes[i];
    }
    return nullptr;
  }

  GamepadHandle mHandle;
  RefPtr<GamepadRemapper> mRemapper;
  nsTArray<uint8_t> mInputReport;
  const PlayStationBluetoothReport* mBluetoothReport = nullptr;
};

bool Gamepad::init(IOHIDDeviceRef aDevice, bool aDefaultRemapper) {
  clear();

  auto elements = CFTypeRefPtr<CFArrayRef>::WrapUnderCreateRule(
      IOHIDDeviceCopyMatchingElements(aDevice, nullptr, kIOHIDOptionsTypeNone));
  if (!elements) {
    return false;
  }

  mDevice = aDevice;
  CFIndex n = CFArrayGetCount(elements.get());
  for (CFIndex i = 0; i < n; i++) {
    IOHIDElementRef element =
        (IOHIDElementRef)CFArrayGetValueAtIndex(elements.get(), i);
    uint32_t usagePage = IOHIDElementGetUsagePage(element);
    uint32_t usage = IOHIDElementGetUsage(element);

    if (usagePage == kDesktopUsagePage && usage >= kAxisUsageMin &&
        usage <= kAxisUsageMax) {
      Axis axis = {aDefaultRemapper ? int(axes.Length())
                                    : static_cast<int>(usage - kAxisUsageMin),
                   element,
                   usagePage,
                   usage,
                   IOHIDElementGetLogicalMin(element),
                   IOHIDElementGetLogicalMax(element)};
      axes.AppendElement(axis);
    } else if (usagePage == kDesktopUsagePage && usage == kDpadUsage &&
               // Don't know how to handle d-pads that return weird values.
               IOHIDElementGetLogicalMax(element) -
                       IOHIDElementGetLogicalMin(element) ==
                   7) {
      Axis axis = {aDefaultRemapper ? int(axes.Length())
                                    : static_cast<int>(usage - kAxisUsageMin),
                   element,
                   usagePage,
                   usage,
                   IOHIDElementGetLogicalMin(element),
                   IOHIDElementGetLogicalMax(element)};
      axes.AppendElement(axis);
    } else if (usagePage == kSimUsagePage &&
               (usage == kAcceleratorUsage || usage == kBrakeUsage)) {
      if (IOHIDElementGetType(element) == kIOHIDElementTypeInput_Button) {
        Button button(int(buttons.Length()), element,
                      IOHIDElementGetLogicalMin(element),
                      IOHIDElementGetLogicalMax(element));
        buttons.AppendElement(button);
      } else {
        Axis axis = {aDefaultRemapper ? int(axes.Length())
                                      : static_cast<int>(usage - kAxisUsageMin),
                     element,
                     usagePage,
                     usage,
                     IOHIDElementGetLogicalMin(element),
                     IOHIDElementGetLogicalMax(element)};
        axes.AppendElement(axis);
      }
    } else if ((usagePage == kButtonUsagePage) ||
               (usagePage == kConsumerPage &&
                (usage == kHomeUsage || usage == kBackUsage))) {
      Button button(int(buttons.Length()), element,
                    IOHIDElementGetLogicalMin(element),
                    IOHIDElementGetLogicalMax(element));
      buttons.AppendElement(button);
    } else {
      // TODO: handle other usage pages
    }
  }

  return true;
}

// A HID device that DeviceAdded held back for the GameController path.
// GCController doesn't expose the vendor/product ids, so GCGamepadAdded looks
// them up here by product name to build the same id string as the IOKit path.
struct DeferredHIDDevice {
  IOHIDDeviceRef device;
  nsCString productName;
  unsigned int vendorId;
  unsigned int productId;
  bool usb;
  TimeStamp firstSeen;
  // No GameController pad claimed it in time, so the IOKit path added it.
  bool fellBack = false;
};

// A controller read through the GameController framework. Lives on, and is
// only touched from, the monitor thread. Holds a manually retained GCController
// (this file is not built with ARC) plus the last-reported input state so the
// poll can emit only changes.
struct GCGamepad {
  GCController* controller;  // retained
  GamepadHandle handle;
  IOHIDDeviceRef hidDevice;  // the claimed DeferredHIDDevice, or null
  bool isSwitchPro;
  uint32_t numButtons;
  bool buttonPressed[kMaxGCNumButtons];
  double buttonValue[kMaxGCNumButtons];
  double axisValue[kStandardNumAxes];
};

// A GameController pad waiting for its IOKit HID device; see
// PollGameControllers.  Monitor thread only.
struct PendingGCController {
  GCController* controller;  // retained
  TimeStamp firstSeen;
};

// This service is created and destroyed in Background thread while
// operates in a seperate thread(We call it Monitor thread here).
class DarwinGamepadService {
 private:
  IOHIDManagerRef mManager;
  Mutex mGamepadsMutex;
  nsTArray<Gamepad> mGamepads MOZ_GUARDED_BY(mGamepadsMutex);

  nsCOMPtr<nsIThread> mMonitorThread;
  nsCOMPtr<nsIThread> mBackgroundThread;
  // Retained run loop of the monitor thread, so that Shutdown() can stop it
  // from the background thread without racing its destruction.
  CFRunLoopRef mRunLoop MOZ_GUARDED_BY(mGamepadsMutex);
  Atomic<bool> mIsRunning;

  // GameController input path. Monitor-thread only.
  CFRunLoopTimerRef mGCPollingTimer = nullptr;
  nsTArray<GCGamepad> mGCGamepads;
  nsTArray<PendingGCController> mPendingGCControllers;
  nsTArray<DeferredHIDDevice> mDeferredHIDDevices;

  // Haptics.  Monitor-thread only, except for the command queue.
  nsTArray<UniquePtr<HapticDevice>> mHapticDevices;
  Mutex mHapticQueueMutex;
  nsTArray<HapticCommand> mHapticQueue MOZ_GUARDED_BY(mHapticQueueMutex);
  CFRunLoopSourceRef mHapticSource MOZ_GUARDED_BY(mHapticQueueMutex) = nullptr;
  CFRunLoopRef mHapticRunLoop MOZ_GUARDED_BY(mHapticQueueMutex) = nullptr;
  bool mHapticQueueClosed MOZ_GUARDED_BY(mHapticQueueMutex) = false;

  static void DeviceAddedCallback(void* data, IOReturn result, void* sender,
                                  IOHIDDeviceRef device);
  static void DeviceRemovedCallback(void* data, IOReturn result, void* sender,
                                    IOHIDDeviceRef device);
  static void InputValueChangedCallback(void* data, IOReturn result,
                                        void* sender, IOHIDValueRef newValue);
  static void GameControllerPollCallback(CFRunLoopTimerRef aTimer, void* aInfo);
  static void GameControllerWakeCallback(void* aInfo);
  static void HapticCommandCallback(void* aInfo);

  void DeviceAdded(IOHIDDeviceRef device, bool aAllowDefer = true);
  void DeviceRemoved(IOHIDDeviceRef device);
  void RemoveHIDGamepad(IOHIDDeviceRef device);
  void InputValueChanged(IOHIDValueRef value);
  void StartupInternal();
  void RunEventLoopOnce();

  void StartGameControllerPoll();
  void StopGameControllerPoll();
  void PollGameControllers() API_AVAILABLE(macos(11.0));
  void GCGamepadAdded(GCController* aController, const nsCString& aName,
                      const DeferredHIDDevice* aHIDDevice)
      API_AVAILABLE(macos(11.0));
  void GCGamepadRemoved(size_t aIndex);
  bool IsClaimed(const DeferredHIDDevice& aDevice) const;

  void RunHapticCommands();
  HapticDevice* FindHapticDevice(GamepadHandle aHandle);
  void RemoveHapticDevice(GamepadHandle aHandle);
  void RefreshHapticEffects() API_AVAILABLE(macos(11.0));
  void PlayHaptic(GamepadHandle aHandle, uint32_t aHapticIndex,
                  const GamepadHapticEffect& aEffect, uint64_t aToken);
  void PlayHIDRumble(HapticDevice& aDevice, const GamepadHapticEffect& aEffect,
                     uint64_t aToken);
  void PlayGameControllerHaptic(HapticDevice& aDevice,
                                const GamepadHapticEffect& aEffect,
                                uint64_t aToken) API_AVAILABLE(macos(11.0));
  void StopHaptic(GamepadHandle aHandle, uint64_t aToken);
  void ClearActiveHaptic(HapticDevice& aDevice, GamepadHapticsResult aResult);
  CFRunLoopTimerRef ScheduleHapticTimer(GamepadHandle aHandle,
                                        uint32_t aDelayMs);
  void HapticTimerFired(GamepadHandle aHandle);
  void ShutdownHaptics();

 public:
  DarwinGamepadService();
  ~DarwinGamepadService();

  static void ReportChangedCallback(void* context, IOReturn result,
                                    void* sender, IOHIDReportType report_type,
                                    uint32_t report_id, uint8_t* report,
                                    CFIndex report_length);
  static void DiscardInputReports(IOHIDDeviceRef aDevice);

  void Startup();
  void Shutdown();
  void SetLightIndicatorColor(const Tainted<GamepadHandle>& aGamepadHandle,
                              const Tainted<uint32_t>& aLightColorIndex,
                              const uint8_t& aRed, const uint8_t& aGreen,
                              const uint8_t& aBlue);
  // Called on the PBackground thread.  Returns false once the monitor thread
  // has stopped taking commands.
  bool QueueHapticCommand(HapticCommand&& aCommand);
  friend class DarwinGamepadServiceStartupRunnable;
  friend class DarwinGamepadServiceShutdownRunnable;
};

class DarwinGamepadServiceStartupRunnable final : public Runnable {
 private:
  ~DarwinGamepadServiceStartupRunnable() = default;
  // This Runnable schedules startup of DarwinGamepadService
  // in a new thread, pointer to DarwinGamepadService is only
  // used by this Runnable within its thread.
  DarwinGamepadService MOZ_NON_OWNING_REF* mService;

 public:
  explicit DarwinGamepadServiceStartupRunnable(DarwinGamepadService* service)
      : Runnable("DarwinGamepadServiceStartupRunnable"), mService(service) {}
  NS_IMETHOD Run() override {
    MOZ_ASSERT(mService);
    mService->StartupInternal();
    return NS_OK;
  }
};

class DarwinGamepadServiceShutdownRunnable final : public Runnable {
 private:
  ~DarwinGamepadServiceShutdownRunnable() = default;

 public:
  // This Runnable schedules shutdown of DarwinGamepadService
  // in background thread.
  explicit DarwinGamepadServiceShutdownRunnable()
      : Runnable("DarwinGamepadServiceStartupRunnable") {}
  NS_IMETHOD Run() override {
    MOZ_ASSERT(gService);
    MOZ_ASSERT(NS_GetCurrentThread() == gService->mBackgroundThread);

    IOHIDManagerRef manager = (IOHIDManagerRef)gService->mManager;

    if (manager) {
      IOHIDManagerClose(manager, 0);
      CFRelease(manager);
      gService->mManager = nullptr;
    }
    gService->mMonitorThread->Shutdown();
    delete gService;
    gService = nullptr;
    return NS_OK;
  }
};

void DarwinGamepadService::DeviceAdded(IOHIDDeviceRef device,
                                       bool aAllowDefer) {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
    return;
  }

  // Gather some identifying information
  auto uintProperty = [&](CFStringRef key) {
    int value;
    auto numberRef =
        reinterpret_cast<CFNumberRef>(IOHIDDeviceGetProperty(device, key));
    if (!numberRef || !CFNumberGetValue(numberRef, kCFNumberIntType, &value)) {
      return 0u;
    }
    return static_cast<unsigned int>(value);
  };

  unsigned int vendorId = uintProperty(CFSTR(kIOHIDVendorIDKey));
  unsigned int productId = uintProperty(CFSTR(kIOHIDProductIDKey));

  char productName[128];
  CFStringRef productRef =
      (CFStringRef)IOHIDDeviceGetProperty(device, CFSTR(kIOHIDProductKey));
  if (!productRef ||
      !CFStringGetCString(productRef, productName, sizeof(productName),
                          kCFStringEncodingASCII) ||
      !productName[0]) {
    SprintfLiteral(productName, "Unknown Device");
  }

  // Xbox One/Series and Switch Pro controllers are read through the
  // GameController framework (see PollGameControllers).  Hold them back here to
  // avoid double-enumeration.
  if (aAllowDefer && UseGameController() &&
      ShouldDeferToGameController(vendorId, productId)) {
    HLOG("DeviceAdded: deferring %04x-%04x (%p) to the GameController path",
         vendorId, productId, device);
    auto transport = static_cast<CFStringRef>(
        IOHIDDeviceGetProperty(device, CFSTR(kIOHIDTransportKey)));
    bool usb = transport && CFGetTypeID(transport) == CFStringGetTypeID() &&
               CFStringCompare(transport, CFSTR(kIOHIDTransportUSBValue), 0) ==
                   kCFCompareEqualTo;
    mDeferredHIDDevices.AppendElement(
        DeferredHIDDevice{device, nsCString(productName), vendorId, productId,
                          usb, TimeStamp::Now()});
    StartGameControllerPoll();
    return;
  }

  // Holding the lock through IOHIDDeviceRegisterInputReportCallback is safe:
  // ReportChangedCallback (which also acquires this lock) is only ever invoked
  // from within CFRunLoopRunInMode on the monitor thread, which is not running
  // while DeviceAdded is executing.
  MutexAutoLock lock(mGamepadsMutex);

  size_t slot = size_t(-1);
  for (size_t i = 0; i < mGamepads.Length(); i++) {
    if (mGamepads[i] == device) return;
    if (slot == size_t(-1) && mGamepads[i].empty()) slot = i;
  }

  if (slot == size_t(-1)) {
    slot = mGamepads.Length();
    mGamepads.AppendElement(Gamepad());
  }

  char buffer[256];
  SprintfLiteral(buffer, "%04x-%04x-%s", vendorId, productId, productName);

  bool defaultRemapper = false;
  RefPtr<GamepadRemapper> remapper =
      GetGamepadRemapper(vendorId, productId, productName, defaultRemapper);
  MOZ_ASSERT(remapper);
  if (!mGamepads[slot].init(device, defaultRemapper)) {
    return;
  }
  mGamepads[slot].mBluetoothReport =
      GetPlayStationBluetoothReport(vendorId, productId);

  remapper->SetAxisCount(mGamepads[slot].numAxes());
  remapper->SetButtonCount(mGamepads[slot].numButtons());

  HLOG("DeviceAdded: '%s' usingDefaultRemapper=%d HID-enumerated axes=%zu "
       "buttons=%zu; remapper exposes axes=%u buttons=%u mapping=%d",
       productName, defaultRemapper, mGamepads[slot].numAxes(),
       mGamepads[slot].numButtons(), remapper->GetAxisCount(),
       remapper->GetButtonCount(),
       static_cast<int>(remapper->GetMappingType()));

  // USB DualShock 4 and DualSense controllers are rumbled through HID output
  // reports, which reach this exact device even when several identical ones
  // are connected.  Bluetooth would need the extended output reports, which
  // carry a CRC (bug 2105950).
  CFStringRef transport =
      (CFStringRef)IOHIDDeviceGetProperty(device, CFSTR(kIOHIDTransportKey));
  nsTArray<uint8_t> rumbleReport;
  const bool hidRumble = transport && CFEqual(transport, CFSTR("USB")) &&
                         remapper->GetRumbleReport(0.0, 0.0, rumbleReport);

  // Otherwise report the effects of a haptics-capable GCController with this
  // product name (macOS 11+ only).  If GameController hasn't seen it yet, we
  // report no effects here and RefreshHapticEffects enables them once it does
  // (see SetGamepadHapticEffects).  A Bluetooth DualShock 4 doesn't rumble
  // from GameController's haptics.  It switches to its extended report after
  // them, but sends only one and then no input reports at all.
  const bool gcHaptics = !hidRumble && mGamepads[slot].mBluetoothReport !=
                                           &kDualshock4BluetoothReport;
  nsDependentCString name(productName);
  uint32_t supportedEffects = 0;
  if (hidRumble) {
    supportedEffects =
        GamepadHapticEffectTypeBit(GamepadHapticEffectType::Dual_rumble);
    HLOG("DeviceAdded: '%s' rumbles through HID output reports", productName);
  } else if (gcHaptics) {
    if (@available(macOS 11.0, *)) {
      @autoreleasepool {
        supportedEffects = HapticEffectsFor(FindGCControllerByName(name));
      }
      HLOG("DeviceAdded: supportedEffects=0x%x for '%s'", supportedEffects,
           productName);
    }
  }

  nsTArray<GamepadButtonTypeOverride> buttonTypeOverrides;
  remapper->GetButtonTypeOverrides(buttonTypeOverrides);
  GamepadHandle handle = service->AddGamepad(
      buffer, remapper->GetMappingType(), remapper->GetButtonCount(),
      remapper->GetAxisCount(), 0, supportedEffects,
      remapper->GetLightIndicatorCount(), remapper->GetTouchEventCount(),
      buttonTypeOverrides);

  if (hidRumble || gcHaptics) {
    auto hapticDevice = std::make_unique<HapticDevice>();
    hapticDevice->mHandle = handle;
    hapticDevice->mName = name;
    hapticDevice->mSupportedEffects = supportedEffects;
    if (hidRumble) {
      hapticDevice->mHIDDevice =
          CFTypeRefPtr<IOHIDDeviceRef>::WrapUnderGetRule(device);
      hapticDevice->mRemapper = remapper;
    }
    mHapticDevices.AppendElement(std::move(hapticDevice));
  }

  nsTArray<GamepadLightIndicatorType> lightTypes;
  remapper->GetLightIndicators(lightTypes);
  for (uint32_t i = 0; i < lightTypes.Length(); ++i) {
    if (lightTypes[i] != GamepadLightIndicator::DefaultType()) {
      service->NewLightIndicatorTypeEvent(handle, i, lightTypes[i]);
    }
  }

  mGamepads[slot].mHandle = handle;
  // A report longer than the buffer is dropped, and PlayStation controllers
  // can switch to longer reports than the remapper parses (see
  // PlayStationBluetoothReport).
  uint32_t reportLength = remapper->GetMaxInputReportLength();
  if (mGamepads[slot].mBluetoothReport) {
    reportLength = std::max(
        reportLength, std::min(uintProperty(CFSTR(kIOHIDMaxInputReportSizeKey)),
                               kPlayStationMaxReportLength));
  }
  mGamepads[slot].mInputReport.SetLength(reportLength);
  mGamepads[slot].mRemapper = remapper.forget();

  IOHIDDeviceRegisterInputReportCallback(
      device, mGamepads[slot].mInputReport.Elements(),
      mGamepads[slot].mInputReport.Length(), ReportChangedCallback,
      &sInputReportContext);
}

void DarwinGamepadService::DeviceRemoved(IOHIDDeviceRef device) {
  HLOG("DeviceRemoved: %p", device);
  mDeferredHIDDevices.RemoveElementsBy(
      [&](const DeferredHIDDevice& d) { return d.device == device; });
  // A GameController pad outliving its HID device can claim the device again
  // when it comes back.
  for (GCGamepad& pad : mGCGamepads) {
    if (pad.hidDevice == device) {
      pad.hidDevice = nullptr;
    }
  }
  RemoveHIDGamepad(device);
}

void DarwinGamepadService::RemoveHIDGamepad(IOHIDDeviceRef device) {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
    return;
  }
  // Holding the lock through IOHIDDeviceRegisterInputReportCallback is safe:
  // this runs from a monitor thread run loop callback, and
  // ReportChangedCallback is another one, so the two never nest.
  Maybe<GamepadHandle> handle;
  {
    MutexAutoLock lock(mGamepadsMutex);
    for (Gamepad& gamepad : mGamepads) {
      if (gamepad == device) {
        DiscardInputReports(device);
        handle = Some(gamepad.mHandle);
        gamepad.clear();
        break;
      }
    }
  }
  if (!handle) {
    return;
  }
  // Stopping an active HID rumble writes to the device, so don't hold
  // mGamepadsMutex through it.
  RemoveHapticDevice(*handle);
  service->RemoveGamepad(*handle);
}

void DarwinGamepadService::DiscardInputReports(IOHIDDeviceRef aDevice) {
  IOHIDDeviceRegisterInputReportCallback(
      aDevice, sDiscardedReport, sizeof(sDiscardedReport),
      ReportChangedCallback, &sInputReportContext);
}

// Only runs from the running service's event loop, so gService is alive.
void DarwinGamepadService::ReportChangedCallback(
    void* context, IOReturn result, void* sender, IOHIDReportType report_type,
    uint32_t report_id, uint8_t* report, CFIndex report_length) {
  if (report_type != kIOHIDReportTypeInput || !report_length ||
      report == sDiscardedReport) {
    return;
  }
  MutexAutoLock lock(gService->mGamepadsMutex);
  for (Gamepad& gamepad : gService->mGamepads) {
    if (gamepad == static_cast<IOHIDDeviceRef>(sender)) {
      gamepad.ReportChanged(report, report_length);
      return;
    }
  }
}

void Gamepad::ReportChanged(uint8_t* report, CFIndex report_len) {
  MOZ_RELEASE_ASSERT(report_len <= CFIndex(mInputReport.Length()));
  if (mBluetoothReport && report[0] != kPlayStationBasicReportId) {
    if (report[0] != mBluetoothReport->mReportId ||
        report_len < mBluetoothReport->mOffset + kPlayStationMinReportLength) {
      return;
    }
    report += mBluetoothReport->mOffset;
    report_len -= mBluetoothReport->mOffset;
    ParsePlayStationReport(report);
  }
  mRemapper->ProcessTouchData(mHandle, report, report_len);
}

// aReport is lined up with the USB input report.  The values are fed to the
// remapper at the raw indices the elements use: the sticks on X/Y/Z/Rz, the
// triggers on Rx/Ry, the hat, and the buttons in USB report bit order.
void Gamepad::ParsePlayStationReport(const uint8_t* aReport) {
  const uint8_t triggers = mBluetoothReport->mTriggers;
  const uint8_t buttonsByte = mBluetoothReport->mButtons;
  for (Axis& axis : axes) {
    uint8_t raw;
    switch (axis.id) {
      case 0:
      case 1:
      case 2:
        raw = aReport[1 + axis.id];
        break;
      case 3:
      case 4:
        raw = aReport[triggers + axis.id - 3];
        break;
      case 5:
        raw = aReport[4];
        break;
      case kDpadUsage - kAxisUsageMin:
        raw = aReport[buttonsByte] & 0x0f;
        break;
      default:
        continue;
    }
    const double v =
        2.0 * (raw - axis.min) / (double)(axis.max - axis.min) - 1.0;
    if (axis.value != v) {
      mRemapper->RemapAxisMoveEvent(mHandle, axis.id, v);
      axis.value = v;
    }
  }

  const uint32_t bits = (aReport[buttonsByte] >> 4) |
                        (aReport[buttonsByte + 1] << 4) |
                        ((aReport[buttonsByte + 2] & 0x03) << 12);
  for (Button& button : buttons) {
    const bool pressed = button.id < 14 && (bits & (1 << button.id));
    if (button.pressed != pressed) {
      mRemapper->RemapButtonEvent(mHandle, button.id, pressed);
      button.pressed = pressed;
    }
  }
}

void DarwinGamepadService::InputValueChanged(IOHIDValueRef value) {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
    return;
  }

  uint32_t value_length = IOHIDValueGetLength(value);
  if (value_length > 4) {
    // Workaround for bizarre issue with PS3 controllers that try to return
    // massive (30+ byte) values and crash IOHIDValueGetIntegerValue
    return;
  }
  IOHIDElementRef element = IOHIDValueGetElement(value);
  IOHIDDeviceRef device = IOHIDElementGetDevice(element);

  MOZ_LOG(
      gMacGamepadLog, mozilla::LogLevel::Verbose,
      ("InputValueChanged: device=%p usagePage=0x%02x usage=0x%02x "
       "value=%lld",
       device, IOHIDElementGetUsagePage(element), IOHIDElementGetUsage(element),
       (long long)IOHIDValueGetIntegerValue(value)));

  MutexAutoLock lock(mGamepadsMutex);
  for (Gamepad& gamepad : mGamepads) {
    if (gamepad == device) {
      // Axis elements represent axes and d-pads.
      if (Axis* axis = gamepad.lookupAxis(element)) {
        const double d = IOHIDValueGetIntegerValue(value);
        const double v =
            2.0f * (d - axis->min) / (double)(axis->max - axis->min) - 1.0f;
        if (axis->value != v) {
          gamepad.mRemapper->RemapAxisMoveEvent(gamepad.mHandle, axis->id, v);
          axis->value = v;
        }
      } else if (Button* button = gamepad.lookupButton(element)) {
        const int iv = IOHIDValueGetIntegerValue(value);
        const bool pressed = iv != 0;
        if (button->pressed != pressed) {
          gamepad.mRemapper->RemapButtonEvent(gamepad.mHandle, button->id,
                                              pressed);
          button->pressed = pressed;
        }
      }
      return;
    }
  }
}

void DarwinGamepadService::DeviceAddedCallback(void* data, IOReturn result,
                                               void* sender,
                                               IOHIDDeviceRef device) {
  DarwinGamepadService* service = (DarwinGamepadService*)data;
  service->DeviceAdded(device);
}

void DarwinGamepadService::DeviceRemovedCallback(void* data, IOReturn result,
                                                 void* sender,
                                                 IOHIDDeviceRef device) {
  DarwinGamepadService* service = (DarwinGamepadService*)data;
  service->DeviceRemoved(device);
}

void DarwinGamepadService::InputValueChangedCallback(void* data,
                                                     IOReturn result,
                                                     void* sender,
                                                     IOHIDValueRef newValue) {
  DarwinGamepadService* service = (DarwinGamepadService*)data;
  service->InputValueChanged(newValue);
}

static CFMutableDictionaryRef MatchingDictionary(UInt32 inUsagePage,
                                                 UInt32 inUsage) {
  CFMutableDictionaryRef dict = CFDictionaryCreateMutable(
      kCFAllocatorDefault, 0, &kCFTypeDictionaryKeyCallBacks,
      &kCFTypeDictionaryValueCallBacks);
  if (!dict) return nullptr;
  CFNumberRef number =
      CFNumberCreate(kCFAllocatorDefault, kCFNumberIntType, &inUsagePage);
  if (!number) {
    CFRelease(dict);
    return nullptr;
  }
  CFDictionarySetValue(dict, CFSTR(kIOHIDDeviceUsagePageKey), number);
  CFRelease(number);

  number = CFNumberCreate(kCFAllocatorDefault, kCFNumberIntType, &inUsage);
  if (!number) {
    CFRelease(dict);
    return nullptr;
  }
  CFDictionarySetValue(dict, CFSTR(kIOHIDDeviceUsageKey), number);
  CFRelease(number);

  return dict;
}

DarwinGamepadService::DarwinGamepadService()
    : mManager(nullptr),
      mGamepadsMutex("DarwinGamepadService::mGamepads"),
      mRunLoop(nullptr),
      mIsRunning(false),
      mHapticQueueMutex("DarwinGamepadService::mHapticQueue") {}

DarwinGamepadService::~DarwinGamepadService() {
  if (mManager != nullptr) CFRelease(mManager);
  mMonitorThread = nullptr;
  mBackgroundThread = nullptr;
  MutexAutoLock lock(mGamepadsMutex);
  if (mRunLoop) {
    CFRelease(mRunLoop);
    mRunLoop = nullptr;
  }
  // RunEventLoopOnce has invalidated the poll timer by now, so just drop the
  // retained controllers.
  for (GCGamepad& pad : mGCGamepads) {
    [pad.controller release];
  }
  mGCGamepads.Clear();
  for (PendingGCController& pending : mPendingGCControllers) {
    [pending.controller release];
  }
  mPendingGCControllers.Clear();
}

void DarwinGamepadService::RunEventLoopOnce() {
  MOZ_ASSERT(NS_GetCurrentThread() == mMonitorThread);
  if (mIsRunning) {
    SInt32 result = CFRunLoopRunInMode(kCFRunLoopDefaultMode,
                                       kDarwinGamepadRunLoopTimeout, false);
    // An empty mode means the IOHIDManager source is gone and no input can
    // arrive anymore. Not expected, but tear down rather than spin.
    if (mIsRunning && result != kCFRunLoopRunFinished) {
      NS_DispatchToCurrentThread(NewNonOwningRunnableMethod(
          "DarwinGamepadService::RunEventLoopOnce", this,
          &DarwinGamepadService::RunEventLoopOnce));
      return;
    }
    mIsRunning = false;
  }

  {
    StaticMutexAutoLock lock(sGCWakeMutex);
    if (sGCWakeSource) {
      CFRunLoopSourceInvalidate(sGCWakeSource);
      CFRelease(sGCWakeSource);
      sGCWakeSource = nullptr;
      CFRelease(sGCWakeRunLoop);
      sGCWakeRunLoop = nullptr;
    }
  }
  StopGameControllerPoll();
  ShutdownHaptics();

  // We schedule a task shutdown and cleaning up resources to Background
  // thread here to make sure no runloop is running to prevent potential race
  // condition.
  RefPtr<Runnable> shutdownTask = new DarwinGamepadServiceShutdownRunnable();
  mBackgroundThread->Dispatch(shutdownTask.forget(), NS_DISPATCH_NORMAL);
}

void DarwinGamepadService::StartupInternal() {
  if (mManager != nullptr) return;

  {
    MutexAutoLock lock(mGamepadsMutex);
    if (!mRunLoop) {
      mRunLoop = CFRunLoopGetCurrent();
      CFRetain(mRunLoop);
    }
  }

  IOHIDManagerRef manager =
      IOHIDManagerCreate(kCFAllocatorDefault, kIOHIDOptionsTypeNone);

  CFMutableDictionaryRef criteria_arr[2];
  criteria_arr[0] = MatchingDictionary(kDesktopUsagePage, kJoystickUsage);
  if (!criteria_arr[0]) {
    CFRelease(manager);
    return;
  }

  criteria_arr[1] = MatchingDictionary(kDesktopUsagePage, kGamepadUsage);
  if (!criteria_arr[1]) {
    CFRelease(criteria_arr[0]);
    CFRelease(manager);
    return;
  }

  CFArrayRef criteria = CFArrayCreate(kCFAllocatorDefault,
                                      (const void**)criteria_arr, 2, nullptr);
  if (!criteria) {
    CFRelease(criteria_arr[1]);
    CFRelease(criteria_arr[0]);
    CFRelease(manager);
    return;
  }

  IOHIDManagerSetDeviceMatchingMultiple(manager, criteria);
  CFRelease(criteria);
  CFRelease(criteria_arr[1]);
  CFRelease(criteria_arr[0]);

  IOHIDManagerRegisterDeviceMatchingCallback(manager, DeviceAddedCallback,
                                             this);
  IOHIDManagerRegisterDeviceRemovalCallback(manager, DeviceRemovedCallback,
                                            this);
  IOHIDManagerRegisterInputValueCallback(manager, InputValueChangedCallback,
                                         this);
  IOHIDManagerScheduleWithRunLoop(manager, CFRunLoopGetCurrent(),
                                  kCFRunLoopDefaultMode);
  IOReturn rv = IOHIDManagerOpen(manager, kIOHIDOptionsTypeNone);
  if (rv != kIOReturnSuccess) {
    CFRelease(manager);
    return;
  }

  mManager = manager;

  {
    CFRunLoopSourceContext context = {};
    context.info = this;
    context.perform = HapticCommandCallback;
    CFRunLoopSourceRef source =
        CFRunLoopSourceCreate(kCFAllocatorDefault, 0, &context);
    CFRunLoopAddSource(CFRunLoopGetCurrent(), source, kCFRunLoopDefaultMode);
    MutexAutoLock lock(mHapticQueueMutex);
    mHapticSource = source;
    mHapticRunLoop = CFRunLoopGetCurrent();
    CFRetain(mHapticRunLoop);
  }

  // Register the wake source before the first poll, so a controller that
  // connects in between still starts the poll.  The first poll picks up
  // controllers that were already connected, and stops the timer again if
  // there are none.  The source also enables haptics on IOKit-path gamepads
  // whose GCController connects after them, so it is needed without the
  // GameController path too.
  {
    CFRunLoopSourceContext context = {};
    context.info = this;
    context.perform = GameControllerWakeCallback;
    CFRunLoopSourceRef source =
        CFRunLoopSourceCreate(kCFAllocatorDefault, 0, &context);
    CFRunLoopAddSource(CFRunLoopGetCurrent(), source, kCFRunLoopDefaultMode);
    StaticMutexAutoLock lock(sGCWakeMutex);
    sGCWakeSource = source;
    sGCWakeRunLoop = CFRunLoopGetCurrent();
    CFRetain(sGCWakeRunLoop);
  }
  if (UseGameController()) {
    StartGameControllerPoll();
  }

  mIsRunning = true;
  RunEventLoopOnce();
}

void DarwinGamepadService::Startup() {
  mBackgroundThread = NS_GetCurrentThread();
  (void)NS_NewNamedThread("Gamepad", getter_AddRefs(mMonitorThread),
                          new DarwinGamepadServiceStartupRunnable(this));
}

// ===========================================================================
// GameController input path (Xbox One/Series and Switch Pro). Monitor-thread
// only. Reads the normalized GCExtendedGamepad profile straight into the W3C
// standard layout.
// ===========================================================================

API_AVAILABLE(macos(11.0))
static nsCString GCControllerName(GCController* aController) {
  if (aController.vendorName) {
    return nsCString([aController.vendorName UTF8String]);
  }
  // The product name of the controller's HID device, so the two still match.
  return nsCString(IsSwitchProController(aController) ? "Pro Controller"
                                                      : "Xbox Controller");
}

bool DarwinGamepadService::IsClaimed(const DeferredHIDDevice& aDevice) const {
  for (const GCGamepad& pad : mGCGamepads) {
    if (pad.hidDevice == aDevice.device) {
      return true;
    }
  }
  return false;
}

// Read the standard-layout button/axis state from a GCExtendedGamepad. The
// optional buttons (View/Options, Guide/Home, thumbstick clicks) are absent on
// some controllers; treat a missing input as released.
API_AVAILABLE(macos(11.0))
static void ReadExtendedGamepad(GCExtendedGamepad* aPad, bool* aPressed,
                                double* aValue, double* aAxes) {
  auto button = [&](StandardButton aIndex, GCControllerButtonInput* aButton) {
    aPressed[aIndex] = aButton ? aButton.isPressed : false;
    aValue[aIndex] = aButton ? aButton.value : 0.0;
  };
  button(kButtonA, aPad.buttonA);
  button(kButtonB, aPad.buttonB);
  button(kButtonX, aPad.buttonX);
  button(kButtonY, aPad.buttonY);
  button(kButtonLeftShoulder, aPad.leftShoulder);
  button(kButtonRightShoulder, aPad.rightShoulder);
  button(kButtonLeftTrigger, aPad.leftTrigger);
  button(kButtonRightTrigger, aPad.rightTrigger);
  button(kButtonBack, aPad.buttonOptions);  // View; nullable
  button(kButtonStart, aPad.buttonMenu);
  button(kButtonLeftThumb, aPad.leftThumbstickButton);    // nullable
  button(kButtonRightThumb, aPad.rightThumbstickButton);  // nullable
  button(kButtonDpadUp, aPad.dpad.up);
  button(kButtonDpadDown, aPad.dpad.down);
  button(kButtonDpadLeft, aPad.dpad.left);
  button(kButtonDpadRight, aPad.dpad.right);
  button(kButtonGuide, aPad.buttonHome);  // Guide/Xbox; nullable
  // GameController reports the y axis as up-positive; the W3C layout is
  // down-positive, so negate the y axes.
  aAxes[0] = aPad.leftThumbstick.xAxis.value;
  aAxes[1] = -aPad.leftThumbstick.yAxis.value;
  aAxes[2] = aPad.rightThumbstick.xAxis.value;
  aAxes[3] = -aPad.rightThumbstick.yAxis.value;
}

void DarwinGamepadService::GCGamepadAdded(GCController* aController,
                                          const nsCString& aName,
                                          const DeferredHIDDevice* aHIDDevice) {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
    return;
  }

  const nsCString& name = aName;
  // Use the same "vendor-product-name" id as the IOKit path when the HID
  // device for this controller has been seen.
  nsCString id(name);
  if (aHIDDevice) {
    id = nsPrintfCString("%04x-%04x-%s", aHIDDevice->vendorId,
                         aHIDDevice->productId, name.get());
  }

  // Over USB, GameController accepts haptic patterns for Xbox controllers but
  // doesn't drive their motors, so don't report haptics for them at all.
  const bool hapticsUnsupported =
      aHIDDevice && aHIDDevice->usb && IsXboxController(aController);
  const uint32_t supportedEffects =
      hapticsUnsupported ? 0 : HapticEffectsFor(aController);

  const uint32_t numButtons =
      CaptureButton(aController) ? kMaxGCNumButtons : kStandardNumButtons;
  GamepadHandle handle =
      service->AddGamepad(id.get(), GamepadMappingType::Standard, numButtons,
                          kStandardNumAxes, 0, supportedEffects, 0, 0);

  HLOG("GCGamepadAdded: '%s' added via GameController, supportedEffects=0x%x",
       name.get(), supportedEffects);

  if (!hapticsUnsupported) {
    auto hapticDevice = std::make_unique<HapticDevice>();
    hapticDevice->mHandle = handle;
    hapticDevice->mName = name;
    hapticDevice->mSupportedEffects = supportedEffects;
    hapticDevice->mGCController = aController;
    mHapticDevices.AppendElement(std::move(hapticDevice));
  }

  GCGamepad pad;
  pad.controller = [aController retain];
  pad.handle = handle;
  pad.hidDevice = aHIDDevice ? aHIDDevice->device : nullptr;
  pad.isSwitchPro = IsSwitchProController(aController);
  pad.numButtons = numButtons;
  // Zero the cached state so the first poll emits any non-default input.
  for (uint32_t i = 0; i < kMaxGCNumButtons; i++) {
    pad.buttonPressed[i] = false;
    pad.buttonValue[i] = 0.0;
  }
  for (uint32_t i = 0; i < kStandardNumAxes; i++) {
    pad.axisValue[i] = 0.0;
  }
  mGCGamepads.AppendElement(pad);
}

void DarwinGamepadService::GCGamepadRemoved(size_t aIndex) {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  const GamepadHandle handle = mGCGamepads[aIndex].handle;
  HLOG("GCGamepadRemoved: hidDevice=%p", mGCGamepads[aIndex].hidDevice);

  // Its HID device is normally removed at the same time; give it the full
  // wait rather than handing it to the IOKit path in the meantime.
  for (DeferredHIDDevice& deferred : mDeferredHIDDevices) {
    if (deferred.device == mGCGamepads[aIndex].hidDevice) {
      deferred.firstSeen = TimeStamp::Now();
    }
  }

  RemoveHapticDevice(handle);
  if (service) {
    service->RemoveGamepad(handle);
  }
  [mGCGamepads[aIndex].controller release];
  mGCGamepads.RemoveElementAt(aIndex);
}

void DarwinGamepadService::PollGameControllers() {
  MOZ_ASSERT(NS_GetCurrentThread() == mMonitorThread);

  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
    return;
  }
  bool waitingForClaim = false;
  // Nothing drains an autorelease pool on the monitor thread, so this poll
  // needs its own.
  @autoreleasepool {
    NSArray<GCController*>* controllers = [GCController controllers];

    // Drop controllers that have disconnected (iterate back-to-front because
    // GCGamepadRemoved erases by index).
    for (size_t i = mGCGamepads.Length(); i-- > 0;) {
      if (![controllers containsObject:mGCGamepads[i].controller]) {
        GCGamepadRemoved(i);
      }
    }
    mPendingGCControllers.RemoveElementsBy(
        [&](const PendingGCController& aPending) {
          if ([controllers containsObject:aPending.controller]) {
            return false;
          }
          [aPending.controller release];
          return true;
        });

    // Add newly connected controllers. Series X|S also report the "Xbox One"
    // product category.
    for (GCController* controller in controllers) {
      if (controller.extendedGamepad == nil ||
          !IsGameControllerPathController(controller)) {
        continue;
      }
      bool tracked = false;
      for (const GCGamepad& pad : mGCGamepads) {
        if (pad.controller == controller) {
          tracked = true;
          break;
        }
      }
      if (tracked) {
        continue;
      }

      // The controller's IOKit HID device supplies the vendor and product ids
      // for gamepad.id, but it can be matched after GameController reports the
      // controller.  Wait briefly for it so the id doesn't depend on that
      // ordering.  Controllers without a matching HID device are added with a
      // name-only id once the wait runs out.
      const nsCString name = GCControllerName(controller);
      DeferredHIDDevice* hidDevice = nullptr;
      for (DeferredHIDDevice& deferred : mDeferredHIDDevices) {
        if (deferred.productName.Equals(name) && !IsClaimed(deferred)) {
          hidDevice = &deferred;
          break;
        }
      }
      size_t pendingIndex = mPendingGCControllers.NoIndex;
      for (size_t i = 0; i < mPendingGCControllers.Length(); i++) {
        if (mPendingGCControllers[i].controller == controller) {
          pendingIndex = i;
          break;
        }
      }
      if (!hidDevice) {
        if (pendingIndex == mPendingGCControllers.NoIndex) {
          mPendingGCControllers.AppendElement(
              PendingGCController{[controller retain], TimeStamp::Now()});
          continue;
        }
        if ((TimeStamp::Now() - mPendingGCControllers[pendingIndex].firstSeen)
                .ToMilliseconds() < kGameControllerHIDWaitMs) {
          continue;
        }
      }
      if (pendingIndex != mPendingGCControllers.NoIndex) {
        [mPendingGCControllers[pendingIndex].controller release];
        mPendingGCControllers.RemoveElementAt(pendingIndex);
      }
      // GameController can report a controller after the IOKit path has
      // already added its HID device; take it over.
      if (hidDevice && hidDevice->fellBack) {
        HLOG("PollGameControllers: GameController taking over '%s'",
             name.get());
        RemoveHIDGamepad(hidDevice->device);
        hidDevice->fellBack = false;
      }
      GCGamepadAdded(controller, name, hidDevice);
    }

    // A HID device that shows up after its controller was added name-only is
    // claimed by that controller.  Deferred devices GameController didn't claim
    // (it doesn't support every controller with Microsoft's vendor id) go to
    // the IOKit path.
    for (DeferredHIDDevice& deferred : mDeferredHIDDevices) {
      if (deferred.fellBack || IsClaimed(deferred)) {
        continue;
      }
      GCGamepad* unclaimedPad = nullptr;
      for (GCGamepad& pad : mGCGamepads) {
        if (!pad.hidDevice &&
            GCControllerName(pad.controller).Equals(deferred.productName)) {
          unclaimedPad = &pad;
          break;
        }
      }
      if (unclaimedPad) {
        unclaimedPad->hidDevice = deferred.device;
        // See hapticsUnsupported in GCGamepadAdded.
        if (deferred.usb && IsXboxController(unclaimedPad->controller) &&
            FindHapticDevice(unclaimedPad->handle)) {
          RemoveHapticDevice(unclaimedPad->handle);
          if (RefPtr<GamepadPlatformService> service =
                  GamepadPlatformService::GetParentService()) {
            service->SetGamepadHapticEffects(unclaimedPad->handle, 0);
          }
        }
        continue;
      }
      if ((TimeStamp::Now() - deferred.firstSeen).ToMilliseconds() <
          kGameControllerClaimWaitMs) {
        waitingForClaim = true;
        continue;
      }
      HLOG(
          "PollGameControllers: nothing claimed %04x-%04x '%s'; GameController "
          "has %lu controller(s)",
          deferred.vendorId, deferred.productId, deferred.productName.get(),
          (unsigned long)controllers.count);
      for (GCController* controller in controllers) {
        HLOG("  vendorName='%s' productCategory='%s' extendedGamepad=%d",
             controller.vendorName ? [controller.vendorName UTF8String] : "",
             controller.productCategory
                 ? [controller.productCategory UTF8String]
                 : "",
             controller.extendedGamepad != nil);
      }
      deferred.fellBack = true;
      DeviceAdded(deferred.device, false);
    }

    // Poll input and emit only changed buttons/axes.  If the profile goes away,
    // report everything as released.
    for (GCGamepad& pad : mGCGamepads) {
      bool pressed[kMaxGCNumButtons] = {};
      double value[kMaxGCNumButtons] = {};
      double axes[kStandardNumAxes] = {};
      if (GCExtendedGamepad* gamepad = pad.controller.extendedGamepad) {
        ReadExtendedGamepad(gamepad, pressed, value, axes);
        // GameController reports a Switch Pro's face buttons by their Nintendo
        // labels; the standard layout is positional.
        if (pad.isSwitchPro) {
          std::swap(pressed[kButtonA], pressed[kButtonB]);
          std::swap(value[kButtonA], value[kButtonB]);
          std::swap(pressed[kButtonX], pressed[kButtonY]);
          std::swap(value[kButtonX], value[kButtonY]);
          if (GCControllerButtonInput* capture =
                  CaptureButton(pad.controller)) {
            pressed[kButtonCapture] = capture.isPressed;
            value[kButtonCapture] = capture.value;
          }
        }
      }
      for (uint32_t b = 0; b < pad.numButtons; b++) {
        if (pressed[b] != pad.buttonPressed[b] ||
            value[b] != pad.buttonValue[b]) {
          service->NewButtonEvent(pad.handle, b, pressed[b], value[b]);
          pad.buttonPressed[b] = pressed[b];
          pad.buttonValue[b] = value[b];
        }
      }
      for (uint32_t a = 0; a < kStandardNumAxes; a++) {
        if (axes[a] != pad.axisValue[a]) {
          service->NewAxisMoveEvent(pad.handle, a, axes[a]);
          pad.axisValue[a] = axes[a];
        }
      }
    }
  }

  // The next GCControllerDidConnectNotification restarts it.
  if (mGCGamepads.IsEmpty() && mPendingGCControllers.IsEmpty() &&
      !waitingForClaim) {
    StopGameControllerPoll();
  }
}

void DarwinGamepadService::StartGameControllerPoll() {
  MOZ_ASSERT(NS_GetCurrentThread() == mMonitorThread);
  if (mGCPollingTimer) {
    return;
  }
  const CFTimeInterval interval = kGameControllerPollInterval / 1000.0;
  CFRunLoopTimerContext context = {0, this, nullptr, nullptr, nullptr};
  mGCPollingTimer = CFRunLoopTimerCreate(
      kCFAllocatorDefault, CFAbsoluteTimeGetCurrent(), interval, 0, 0,
      GameControllerPollCallback, &context);
  CFRunLoopAddTimer(CFRunLoopGetCurrent(), mGCPollingTimer,
                    kCFRunLoopDefaultMode);
}

void DarwinGamepadService::StopGameControllerPoll() {
  MOZ_ASSERT(NS_GetCurrentThread() == mMonitorThread);
  if (mGCPollingTimer) {
    CFRunLoopTimerInvalidate(mGCPollingTimer);
    CFRelease(mGCPollingTimer);
    mGCPollingTimer = nullptr;
  }
}

void DarwinGamepadService::GameControllerWakeCallback(void* aInfo) {
  DarwinGamepadService* service = static_cast<DarwinGamepadService*>(aInfo);
  if (UseGameController()) {
    service->StartGameControllerPoll();
  }
  if (@available(macOS 11.0, *)) {
    @autoreleasepool {
      service->RefreshHapticEffects();
    }
  }
}

void DarwinGamepadService::GameControllerPollCallback(CFRunLoopTimerRef aTimer,
                                                      void* aInfo) {
  DarwinGamepadService* service = static_cast<DarwinGamepadService*>(aInfo);
  if (@available(macOS 11.0, *)) {
    service->PollGameControllers();
  }
}

void DarwinGamepadService::Shutdown() {
  // Flipping this flag will stop the eventloop in Monitor thread
  // and dispatch a task destroying and cleaning up resources in
  // Background thread. Stopping the run loop wakes the Monitor thread
  // early if it is blocked waiting for input.
  mIsRunning = false;
  MutexAutoLock lock(mGamepadsMutex);
  if (mRunLoop) {
    CFRunLoopStop(mRunLoop);
  }
}

void DarwinGamepadService::SetLightIndicatorColor(
    const Tainted<GamepadHandle>& aGamepadHandle,
    const Tainted<uint32_t>& aLightColorIndex, const uint8_t& aRed,
    const uint8_t& aGreen, const uint8_t& aBlue) {
  // We get aControllerIdx from GamepadPlatformService::AddGamepad(),
  // It begins from 1 and is stored at Gamepad.id.
  IOHIDDeviceRef device = nullptr;
  nsTArray<uint8_t> report;
  {
    MutexAutoLock lock(mGamepadsMutex);
    // the tainting macro confuses clang
    MOZ_PUSH_IGNORE_THREAD_SAFETY
    const Gamepad* gamepad = MOZ_FIND_AND_VALIDATE(
        aGamepadHandle, list_item.mHandle == aGamepadHandle, mGamepads);
    MOZ_POP_THREAD_SAFETY
    if (!gamepad) {
      MOZ_ASSERT(false);
      return;
    }

    RefPtr<GamepadRemapper> remapper = gamepad->mRemapper;
    if (!remapper ||
        MOZ_IS_VALID(aLightColorIndex,
                     remapper->GetLightIndicatorCount() <= aLightColorIndex)) {
      MOZ_ASSERT(false);
      return;
    }

    remapper->GetLightColorReport(aRed, aGreen, aBlue, report);
    device = gamepad->Device();
  }
  if (device) {
    IOReturn success =
        IOHIDDeviceSetReport(device, kIOHIDReportTypeOutput, report[0],
                             report.Elements(), report.Length());
    MOZ_ASSERT(success == kIOReturnSuccess);
    (void)success;
  }
}

// ===========================================================================
// macOS haptics.  Monitor-thread only, except where noted.
// ===========================================================================

static void ResolveHaptic(uint64_t aToken, GamepadHapticsResult aResult) {
  RefPtr<GamepadPlatformService> svc =
      GamepadPlatformService::GetParentService();
  if (svc) {
    svc->ResolveHapticPromise(aToken, aResult);
  }
}

static void WriteRumbleReport(IOHIDDeviceRef aDevice,
                              const GamepadRemapper* aRemapper, double aStrong,
                              double aWeak) {
  nsTArray<uint8_t> report;
  if (!aRemapper->GetRumbleReport(aStrong, aWeak, report)) {
    return;
  }
  IOReturn result =
      IOHIDDeviceSetReport(aDevice, kIOHIDReportTypeOutput, report[0],
                           report.Elements(), report.Length());
  if (result != kIOReturnSuccess) {
    HLOG("WriteRumbleReport: IOHIDDeviceSetReport failed: 0x%x", result);
  }
}

ActiveHaptic::~ActiveHaptic() {
  if (mTimer) {
    CFRunLoopTimerInvalidate(mTimer);
    CFRelease(mTimer);
  }
  if (mHIDRumbling) {
    WriteRumbleReport(mHIDDevice.get(), mRemapper, 0.0, 0.0);
  }
  if (@available(macOS 11.0, *)) {
    for (id<CHHapticPatternPlayer> player : mPlayers) {
      if (player) {
        NSError* err = nil;
        [player stopAtTime:0 error:&err];
        [player release];
      }
    }
  }
}

void HapticDevice::ReleaseEngines() {
  if (@available(macOS 11.0, *)) {
    for (CHHapticEngine*& engine : mEngines) {
      if (engine) {
        [engine stopWithCompletionHandler:nil];
        [engine release];
        engine = nil;
      }
    }
  }
  [mEngineController release];
  mEngineController = nil;
}

HapticDevice::~HapticDevice() {
  mActive = nullptr;
  ReleaseEngines();
}

API_AVAILABLE(macos(11.0))
static GCHapticsLocality ToGCHapticsLocality(HapticLocality aLocality) {
  switch (aLocality) {
    case kHapticLeftHandle:
      return GCHapticsLocalityLeftHandle;
    case kHapticRightHandle:
      return GCHapticsLocalityRightHandle;
    case kHapticLeftTrigger:
      return GCHapticsLocalityLeftTrigger;
    case kHapticRightTrigger:
    case kHapticLocalityCount:
      break;
  }
  return GCHapticsLocalityRightTrigger;
}

// Start a continuous effect of aIntensity on aLocality of aController and
// return the retained player, reusing aDevice's engine for that locality.
// Returns nil on zero intensity or any failure.
API_AVAILABLE(macos(11.0))
static id<CHHapticPatternPlayer> StartLocalityPlayer(
    HapticDevice& aDevice, GCController* aController, HapticLocality aLocality,
    double aIntensity, uint32_t aDurationMs, uint32_t aStartDelayMs) {
  if (aIntensity <= 0.0) {
    return nil;
  }
  if (aDevice.mEngineController != aController) {
    aDevice.ReleaseEngines();
    aDevice.mEngineController = [aController retain];
  }
  CHHapticEngine*& engine = aDevice.mEngines[aLocality];
  if (!engine) {
    engine = [[aController.haptics
        createEngineWithLocality:ToGCHapticsLocality(aLocality)] retain];
    if (!engine) {
      HLOG("StartLocalityPlayer: createEngineWithLocality returned nil");
      return nil;
    }
    // Let an idle engine stop; startAndReturnError restarts it.
    engine.autoShutdownEnabled = YES;
  }
  // Drop an engine that failed, so the next effect creates a fresh one.
  auto dropEngine = [&engine]() {
    [engine stopWithCompletionHandler:nil];
    [engine release];
    engine = nil;
  };

  NSError* err = nil;
  if (![engine startAndReturnError:&err]) {
    HLOG("StartLocalityPlayer: startAndReturnError failed: %s",
         err ? [[err localizedDescription] UTF8String] : "(no error)");
    dropEngine();
    return nil;
  }

  CHHapticEventParameter* intensity = [[[CHHapticEventParameter alloc]
      initWithParameterID:CHHapticEventParameterIDHapticIntensity
                    value:(float)aIntensity] autorelease];
  CHHapticEvent* event = [[[CHHapticEvent alloc]
      initWithEventType:CHHapticEventTypeHapticContinuous
             parameters:@[ intensity ]
           relativeTime:aStartDelayMs / 1000.0
               duration:aDurationMs / 1000.0] autorelease];
  CHHapticPattern* pattern =
      [[[CHHapticPattern alloc] initWithEvents:@[ event ]
                                    parameters:@[]
                                         error:&err] autorelease];
  if (!pattern) {
    HLOG("StartLocalityPlayer: pattern creation failed: %s",
         err ? [[err localizedDescription] UTF8String] : "(no error)");
    return nil;
  }
  id<CHHapticPatternPlayer> player = [engine createPlayerWithPattern:pattern
                                                               error:&err];
  if (!player) {
    HLOG("StartLocalityPlayer: createPlayerWithPattern failed: %s",
         err ? [[err localizedDescription] UTF8String] : "(no error)");
    dropEngine();
    return nil;
  }
  if (![player startAtTime:0 error:&err]) {
    HLOG("StartLocalityPlayer: player startAtTime failed: %s",
         err ? [[err localizedDescription] UTF8String] : "(no error)");
    dropEngine();
    return nil;
  }
  HLOG("StartLocalityPlayer: started locality player, intensity=%.2f",
       aIntensity);
  return [player retain];
}

bool DarwinGamepadService::QueueHapticCommand(HapticCommand&& aCommand) {
  MutexAutoLock lock(mHapticQueueMutex);
  // No gamepad can have been added before the source exists, and none will be
  // if StartupInternal failed before creating it.
  if (mHapticQueueClosed || !mHapticSource) {
    return false;
  }
  mHapticQueue.AppendElement(std::move(aCommand));
  CFRunLoopSourceSignal(mHapticSource);
  CFRunLoopWakeUp(mHapticRunLoop);
  return true;
}

void DarwinGamepadService::HapticCommandCallback(void* aInfo) {
  static_cast<DarwinGamepadService*>(aInfo)->RunHapticCommands();
}

void DarwinGamepadService::RunHapticCommands() {
  MOZ_ASSERT(NS_GetCurrentThread() == mMonitorThread);
  nsTArray<HapticCommand> commands;
  {
    MutexAutoLock lock(mHapticQueueMutex);
    commands = std::move(mHapticQueue);
  }
  @autoreleasepool {
    for (const HapticCommand& command : commands) {
      if (command.mEffect) {
        PlayHaptic(command.mHandle, command.mHapticIndex, *command.mEffect,
                   command.mToken);
      } else {
        StopHaptic(command.mHandle, command.mToken);
      }
    }
  }
}

HapticDevice* DarwinGamepadService::FindHapticDevice(GamepadHandle aHandle) {
  for (UniquePtr<HapticDevice>& device : mHapticDevices) {
    if (device->mHandle == aHandle) {
      return device.get();
    }
  }
  return nullptr;
}

void DarwinGamepadService::RemoveHapticDevice(GamepadHandle aHandle) {
  for (size_t i = 0; i < mHapticDevices.Length(); i++) {
    if (mHapticDevices[i]->mHandle == aHandle) {
      // Called from IOKit callouts too, which have no autorelease pool.
      @autoreleasepool {
        ClearActiveHaptic(*mHapticDevices[i], GamepadHapticsResult::Preempted);
        mHapticDevices.RemoveElementAt(i);
      }
      return;
    }
  }
}

// Enable haptics on gamepads whose GCController wasn't known (or had no
// haptics yet) when they were added.
void DarwinGamepadService::RefreshHapticEffects() {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
    return;
  }
  for (UniquePtr<HapticDevice>& device : mHapticDevices) {
    if (device->mSupportedEffects || device->mHIDDevice) {
      continue;
    }
    GCController* controller = device->mGCController
                                   ? device->mGCController
                                   : FindGCControllerByName(device->mName);
    device->mSupportedEffects = HapticEffectsFor(controller);
    if (device->mSupportedEffects) {
      HLOG("RefreshHapticEffects: enabling haptics for '%s' (effects=0x%x)",
           device->mName.get(), device->mSupportedEffects);
      service->SetGamepadHapticEffects(device->mHandle,
                                       device->mSupportedEffects);
    }
  }
}

void DarwinGamepadService::ClearActiveHaptic(HapticDevice& aDevice,
                                             GamepadHapticsResult aResult) {
  if (!aDevice.mActive) {
    return;
  }
  const uint64_t token = aDevice.mActive->mToken;
  aDevice.mActive = nullptr;  // the destructor stops the effect
  ResolveHaptic(token, aResult);
}

CFRunLoopTimerRef DarwinGamepadService::ScheduleHapticTimer(
    GamepadHandle aHandle, uint32_t aDelayMs) {
  CFRunLoopTimerRef timer = CFRunLoopTimerCreateWithHandler(
      kCFAllocatorDefault, CFAbsoluteTimeGetCurrent() + aDelayMs / 1000.0, 0, 0,
      0, ^(CFRunLoopTimerRef) {
        @autoreleasepool {
          HapticTimerFired(aHandle);
        }
      });
  CFRunLoopAddTimer(CFRunLoopGetCurrent(), timer, kCFRunLoopDefaultMode);
  return timer;
}

// Core Haptics emits no completion event, so the timer is the single source of
// truth for resolving the promise (mirrors the Windows/Linux backends).  A
// pending timer belongs to the device's current effect: replacing or clearing
// the effect invalidates it.
void DarwinGamepadService::HapticTimerFired(GamepadHandle aHandle) {
  HapticDevice* device = FindHapticDevice(aHandle);
  if (!device || !device->mActive) {
    return;
  }
  ActiveHaptic& active = *device->mActive;
  if (active.mStartPending) {
    active.mStartPending = false;
    active.mHIDRumbling = true;
    WriteRumbleReport(active.mHIDDevice.get(), active.mRemapper, active.mStrong,
                      active.mWeak);
    CFRunLoopTimerInvalidate(active.mTimer);
    CFRelease(active.mTimer);
    active.mTimer = ScheduleHapticTimer(aHandle, active.mDurationMs);
    return;
  }
  ClearActiveHaptic(*device, GamepadHapticsResult::Complete);
}

void DarwinGamepadService::PlayHaptic(GamepadHandle aHandle,
                                      uint32_t aHapticIndex,
                                      const GamepadHapticEffect& aEffect,
                                      uint64_t aToken) {
  // A standard gamepad exposes a single haptic actuator, at index 0.
  HapticDevice* device =
      aHapticIndex == 0 ? FindHapticDevice(aHandle) : nullptr;
  if (!device) {
    ResolveHaptic(aToken, GamepadHapticsResult::Complete);
    return;
  }
  if (device->mHIDDevice) {
    PlayHIDRumble(*device, aEffect, aToken);
    return;
  }
  if (@available(macOS 11.0, *)) {
    PlayGameControllerHaptic(*device, aEffect, aToken);
    return;
  }
  ResolveHaptic(aToken, GamepadHapticsResult::Complete);
}

void DarwinGamepadService::PlayHIDRumble(HapticDevice& aDevice,
                                         const GamepadHapticEffect& aEffect,
                                         uint64_t aToken) {
  // A new effect preempts whatever is currently playing on this gamepad.
  ClearActiveHaptic(aDevice, GamepadHapticsResult::Preempted);

  const uint32_t durationMs = aEffect.DurationMs();
  const uint32_t startDelayMs = aEffect.StartDelayMs();
  HLOG("PlayHIDRumble: strong=%.2f weak=%.2f duration=%u startDelay=%u",
       aEffect.StrongMagnitude(), aEffect.WeakMagnitude(), durationMs,
       startDelayMs);

  auto active = std::make_unique<ActiveHaptic>();
  active->mToken = aToken;
  active->mHIDDevice = aDevice.mHIDDevice;
  active->mRemapper = aDevice.mRemapper;
  active->mStrong = aEffect.StrongMagnitude();
  active->mWeak = aEffect.WeakMagnitude();
  active->mDurationMs = durationMs;
  if (durationMs && startDelayMs) {
    active->mStartPending = true;
    active->mTimer = ScheduleHapticTimer(aDevice.mHandle, startDelayMs);
  } else {
    if (durationMs) {
      active->mHIDRumbling = true;
      WriteRumbleReport(active->mHIDDevice.get(), active->mRemapper,
                        active->mStrong, active->mWeak);
    }
    active->mTimer =
        ScheduleHapticTimer(aDevice.mHandle, startDelayMs + durationMs);
  }
  aDevice.mActive = std::move(active);
}

void DarwinGamepadService::PlayGameControllerHaptic(
    HapticDevice& aDevice, const GamepadHapticEffect& aEffect,
    uint64_t aToken) {
  GCController* match =
      aDevice.mGCController
          ? (aDevice.mGCController.haptics ? aDevice.mGCController : nil)
          : FindGCControllerByName(aDevice.mName);
  HLOG("PlayGameControllerHaptic: name='%s' matchedController=%s strong=%.2f "
       "weak=%.2f leftTrigger=%.2f rightTrigger=%.2f duration=%u "
       "startDelay=%u",
       aDevice.mName.get(), match ? "yes" : "NO", aEffect.StrongMagnitude(),
       aEffect.WeakMagnitude(), aEffect.LeftTrigger(), aEffect.RightTrigger(),
       aEffect.DurationMs(), aEffect.StartDelayMs());
  if (!match) {
    ResolveHaptic(aToken, GamepadHapticsResult::Complete);
    return;
  }

  if (MOZ_LOG_TEST(gMacGamepadLog, mozilla::LogLevel::Debug)) {
    NSMutableString* localities = [NSMutableString string];
    for (GCHapticsLocality locality in match.haptics.supportedLocalities) {
      [localities appendFormat:@"%@ ", locality];
    }
    HLOG("PlayGameControllerHaptic: supportedLocalities=[ %s]",
         [localities UTF8String]);
  }

  // A new effect preempts whatever is currently playing on this gamepad.
  ClearActiveHaptic(aDevice, GamepadHapticsResult::Preempted);

  const uint32_t durationMs = aEffect.DurationMs();
  const uint32_t startDelayMs = aEffect.StartDelayMs();
  auto active = std::make_unique<ActiveHaptic>();
  active->mToken = aToken;
  active->mPlayers[kHapticLeftHandle] =
      StartLocalityPlayer(aDevice, match, kHapticLeftHandle,
                          aEffect.StrongMagnitude(), durationMs, startDelayMs);
  active->mPlayers[kHapticRightHandle] =
      StartLocalityPlayer(aDevice, match, kHapticRightHandle,
                          aEffect.WeakMagnitude(), durationMs, startDelayMs);

  // Trigger localities: only available on Xbox One/Series controllers whose
  // GCDeviceHaptics reports both of them.
  NSSet* locs = match.haptics.supportedLocalities;
  if ([locs containsObject:GCHapticsLocalityLeftTrigger] &&
      [locs containsObject:GCHapticsLocalityRightTrigger]) {
    active->mPlayers[kHapticLeftTrigger] =
        StartLocalityPlayer(aDevice, match, kHapticLeftTrigger,
                            aEffect.LeftTrigger(), durationMs, startDelayMs);
    active->mPlayers[kHapticRightTrigger] =
        StartLocalityPlayer(aDevice, match, kHapticRightTrigger,
                            aEffect.RightTrigger(), durationMs, startDelayMs);
  }

  active->mTimer =
      ScheduleHapticTimer(aDevice.mHandle, startDelayMs + durationMs);
  aDevice.mActive = std::move(active);
}

void DarwinGamepadService::StopHaptic(GamepadHandle aHandle, uint64_t aToken) {
  // Stop the playing effect (resolving it "preempted")...
  if (HapticDevice* device = FindHapticDevice(aHandle)) {
    ClearActiveHaptic(*device, GamepadHapticsResult::Preempted);
  }
  // ...then resolve reset()'s own promise.
  ResolveHaptic(aToken, GamepadHapticsResult::Complete);
}

void DarwinGamepadService::ShutdownHaptics() {
  MOZ_ASSERT(NS_GetCurrentThread() == mMonitorThread);
  nsTArray<HapticCommand> pending;
  {
    MutexAutoLock lock(mHapticQueueMutex);
    mHapticQueueClosed = true;
    pending = std::move(mHapticQueue);
    if (mHapticSource) {
      CFRunLoopSourceInvalidate(mHapticSource);
      CFRelease(mHapticSource);
      mHapticSource = nullptr;
      CFRelease(mHapticRunLoop);
      mHapticRunLoop = nullptr;
    }
  }
  for (const HapticCommand& command : pending) {
    ResolveHaptic(command.mToken, GamepadHapticsResult::Complete);
  }
  @autoreleasepool {
    for (UniquePtr<HapticDevice>& device : mHapticDevices) {
      ClearActiveHaptic(*device, GamepadHapticsResult::Preempted);
    }
    mHapticDevices.Clear();
  }
}

// Main-thread state.
static id sGCConnectObserver = nil;

// While Firefox is frontmost, pressing the Xbox or Home button opens Launchpad
// (and holding it opens the app switcher) unless the app opts out, so content
// couldn't use it.  Opt out while gamepads are being monitored.  Main thread.
API_AVAILABLE(macos(11.0))
static void SetHomeButtonSystemGestures(GCSystemGestureState aState) {
  MOZ_ASSERT(NS_IsMainThread());
  for (GCController* controller in [GCController controllers]) {
    if (!IsGameControllerPathController(controller)) {
      continue;
    }
    if (GCControllerButtonInput* home = controller.extendedGamepad.buttonHome) {
      home.preferredSystemGestureState = aState;
    }
  }
}

// Start observing GCController connections. Main thread.
static void StartObservingGameControllers() {
  MOZ_ASSERT(NS_IsMainThread());
  if (@available(macOS 11.0, *)) {
    if (sGCConnectObserver) {
      return;
    }
    NSNotificationCenter* nc = [NSNotificationCenter defaultCenter];
    sGCConnectObserver = [[nc
        addObserverForName:GCControllerDidConnectNotification
                    object:nil
                     queue:[NSOperationQueue mainQueue]
                usingBlock:^(NSNotification*) {
                  // A notification queued before
                  // StopObservingGameControllers() removed the observer can
                  // still be delivered.
                  if (!sGCConnectObserver) {
                    return;
                  }
                  SetHomeButtonSystemGestures(GCSystemGestureStateDisabled);
                  WakeGameControllerPoll();
                }] retain];
    SetHomeButtonSystemGestures(GCSystemGestureStateDisabled);
    // A controller GameController found before the connect observer was
    // registered won't get a notification, and the startup poll may have run
    // before GameController listed it.
    WakeGameControllerPoll();
    if (@available(macOS 11.3, *)) {
      // The IOKit path gets input while Firefox isn't frontmost; match that.
      GCController.shouldMonitorBackgroundEvents = YES;
    }
  }
}

// Undo StartObservingGameControllers. Main thread.
static void StopObservingGameControllers() {
  MOZ_ASSERT(NS_IsMainThread());
  if (@available(macOS 11.0, *)) {
    SetHomeButtonSystemGestures(GCSystemGestureStateEnabled);
  }
  if (@available(macOS 11.3, *)) {
    GCController.shouldMonitorBackgroundEvents = NO;
  }
  if (sGCConnectObserver) {
    [[NSNotificationCenter defaultCenter] removeObserver:sGCConnectObserver];
    [sGCConnectObserver release];
    sGCConnectObserver = nil;
  }
}

}  // namespace

namespace mozilla {
namespace dom {

void StartGamepadMonitoring() {
  ::mozilla::ipc::AssertIsOnBackgroundThread();
  if (gService) {
    return;
  }

  gService = new DarwinGamepadService();
  gService->Startup();

  NS_DispatchToMainThread(
      NS_NewRunnableFunction("StartObservingGameControllers",
                             [] { StartObservingGameControllers(); }));
}

void StopGamepadMonitoring() {
  ::mozilla::ipc::AssertIsOnBackgroundThread();
  if (!gService) {
    return;
  }

  NS_DispatchToMainThread(NS_NewRunnableFunction(
      "StopObservingGameControllers", [] { StopObservingGameControllers(); }));

  // Calling Shutdown() will delete gService as well
  gService->Shutdown();
}

void SetGamepadLightIndicatorColor(const Tainted<GamepadHandle>& aGamepadHandle,
                                   const Tainted<uint32_t>& aLightColorIndex,
                                   const uint8_t& aRed, const uint8_t& aGreen,
                                   const uint8_t& aBlue) {
  MOZ_ASSERT(gService);
  if (!gService) {
    return;
  }
  gService->SetLightIndicatorColor(aGamepadHandle, aLightColorIndex, aRed,
                                   aGreen, aBlue);
}

// The handle and index are only used to look up the device on the monitor
// thread; they never index memory, so they are untainted here.
void PlayGamepadHapticEffect(const Tainted<GamepadHandle>& aHandle,
                             const Tainted<uint32_t>& aHapticIndex,
                             const GamepadHapticEffect& aEffect,
                             uint64_t aToken) {
  HapticCommand command{
      MOZ_NO_VALIDATE(aHandle,
                      "Only used for a device lookup on the monitor thread."),
      MOZ_NO_VALIDATE(aHapticIndex,
                      "Only used to reject non-zero actuator indices."),
      Some(aEffect), aToken};
  if (!gService || !gService->QueueHapticCommand(std::move(command))) {
    ResolveHaptic(aToken, GamepadHapticsResult::Complete);
  }
}

void StopGamepadHapticEffect(const Tainted<GamepadHandle>& aHandle,
                             const Tainted<uint32_t>&, uint64_t aToken) {
  HapticCommand command{
      MOZ_NO_VALIDATE(aHandle,
                      "Only used for a device lookup on the monitor thread."),
      0, Nothing(), aToken};
  if (!gService || !gService->QueueHapticCommand(std::move(command))) {
    ResolveHaptic(aToken, GamepadHapticsResult::Complete);
  }
}

}  // namespace dom
}  // namespace mozilla
