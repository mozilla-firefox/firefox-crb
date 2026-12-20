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
#include "nsITimer.h"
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

// GameController input path (Xbox One/Series). Their IOKit HID support is
// incomplete and varies with the macOS version and controller firmware, so we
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
};

// Lets the main-thread GCController connect observer wake the monitor thread
// to start the GameController poll.  The source is registered on the monitor
// thread's run loop by StartupInternal and invalidated before the service is
// destroyed.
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

// HID devices that GameController may also report as an "Xbox One" controller
// (see PollGameControllers).  The set isn't fixed: it includes third-party pads
// using Microsoft's vendor and product ids (e.g. the 8BitDo Pro 2 in X-input
// mode reports itself as an Xbox 360 controller) and varies with the macOS
// version, so DeviceAdded holds every such device back until GameController
// claims it or kGameControllerClaimWaitMs runs out.
static bool ShouldDeferToGameController(unsigned int aVendorId) {
  return aVendorId == 0x045e;
}

// macOS haptics (GameController + CoreHaptics) cross-thread registry.
//
// GameController posts its connect/disconnect notifications on the main
// thread, so the GCController lookup and the CoreHaptics engines are kept there
// too, but gamepads are enumerated on the monitor thread and the haptic hooks
// are called on the PBackground thread. GCController also exposes no USB
// vendor/product id -- only `vendorName` (usually the product name) -- so we
// correlate against the IOHIDDevice's product string. The main thread keeps
// the set of haptics-capable controller names current (via GCController
// connect/disconnect notifications); `DeviceAdded` (monitor thread) reads it to
// decide the actuator count, and the play/stop hooks dispatch to the main
// thread and look the controller up there.
struct HapticDevice {
  GamepadHandle mHandle;
  nsCString mName;
  // Supported-effects bitmask (GamepadHapticEffectTypeBit). Zero until
  // the GCController wins the connect-ordering race or
  // RefreshHapticControllerNames enables it.
  uint32_t mSupportedEffects;
  // The GCController a GameController-path gamepad was added for, so effects
  // reach that controller even when another one has the same name.  Identity
  // only; never dereferenced.  Null for IOKit-path gamepads, which can only be
  // matched by name.
  const void* mGCController = nullptr;
  // Set for USB controllers rumbled directly through HID output reports (see
  // GamepadRemapper::GetRumbleReport) instead of through a GCController.
  CFTypeRefPtr<IOHIDDeviceRef> mHIDDevice;
  RefPtr<GamepadRemapper> mRemapper;
};
static StaticMutex sHapticRegistryMutex;
// vendorName of every connected GCController that currently advertises haptics.
static nsTArray<nsCString> sHapticControllerNames
    MOZ_GUARDED_BY(sHapticRegistryMutex);
// Subset of sHapticControllerNames: controllers that also support both
// GCHapticsLocalityLeftTrigger and GCHapticsLocalityRightTrigger.
static nsTArray<nsCString> sTriggerCapableControllerNames
    MOZ_GUARDED_BY(sHapticRegistryMutex);
// Every added gamepad and its product name, so the main-thread play path can
// recover the product name (hence the GCController) from a GamepadHandle, and
// so RefreshHapticControllerNames can enable haptics on a gamepad whose
// GCController showed up after it was added.
static nsTArray<HapticDevice> sHapticDevices
    MOZ_GUARDED_BY(sHapticRegistryMutex);

// The effects mask for a gamepad whose IOKit product name or GCController
// vendorName is aName.
static uint32_t HapticEffectsForName(const nsACString& aName)
    MOZ_REQUIRES(sHapticRegistryMutex) {
  if (!sHapticControllerNames.Contains(aName)) {
    return 0;
  }
  uint32_t effects =
      GamepadHapticEffectTypeBit(GamepadHapticEffectType::Dual_rumble);
  if (sTriggerCapableControllerNames.Contains(aName)) {
    effects |=
        GamepadHapticEffectTypeBit(GamepadHapticEffectType::Trigger_rumble);
  }
  return effects;
}

// Defined with the rest of the haptics code below; used by DeviceRemoved.
static void ClearActiveHaptic(GamepadHandle aHandle,
                              GamepadHapticsResult aResult);

// IOKit can't unregister a device's input report callback: the null callback
// passed to unregister changes the registration's hash, so it's never found.
// Even if it were, IOKit would keep writing the device's reports into the last
// buffer registered.  So every device is registered with this one context,
// which the callback doesn't use, and a gamepad that goes away while its device
// is still connected (see PollGameControllers) points the device's reports at
// sDiscardedReport rather than at a buffer that may be freed.
static uint8_t sInputReportContext;
static uint8_t sDiscardedReport[64];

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
  }
  bool init(IOHIDDeviceRef device, bool defaultRemapper);
  void ReportChanged(uint8_t* report, CFIndex report_length);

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
  bool buttonPressed[kStandardNumButtons];
  double buttonValue[kStandardNumButtons];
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

  static void DeviceAddedCallback(void* data, IOReturn result, void* sender,
                                  IOHIDDeviceRef device);
  static void DeviceRemovedCallback(void* data, IOReturn result, void* sender,
                                    IOHIDDeviceRef device);
  static void InputValueChangedCallback(void* data, IOReturn result,
                                        void* sender, IOHIDValueRef newValue);
  static void GameControllerPollCallback(CFRunLoopTimerRef aTimer, void* aInfo);
  static void GameControllerWakeCallback(void* aInfo);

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
                          kCFStringEncodingASCII)) {
    SprintfLiteral(productName, "Unknown Device");
  }

  // Xbox One/Series controllers are read through the GameController framework
  // (see PollGameControllers).  Hold them back here to avoid
  // double-enumeration.
  if (aAllowDefer && UseGameController() &&
      ShouldDeferToGameController(vendorId)) {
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
      GetGamepadRemapper(vendorId, productId, defaultRemapper);
  MOZ_ASSERT(remapper);
  if (!mGamepads[slot].init(device, defaultRemapper)) {
    return;
  }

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
  // switch the controller to input reports we don't parse.
  CFStringRef transport =
      (CFStringRef)IOHIDDeviceGetProperty(device, CFSTR(kIOHIDTransportKey));
  nsTArray<uint8_t> rumbleReport;
  const bool hidRumble = transport && CFEqual(transport, CFSTR("USB")) &&
                         remapper->GetRumbleReport(0.0, 0.0, rumbleReport);

  // Otherwise report dual-rumble when a haptics-capable GCController with this
  // product name is connected (the main-thread registry below; macOS 11+
  // only). If the GCController hasn't been seen yet (connect-ordering race), we
  // report no effects here and RefreshHapticControllerNames enables them later
  // once GameController catches up (see SetGamepadHapticEffects).
  nsDependentCString name(productName);
  uint32_t supportedEffects = 0;
  if (hidRumble) {
    supportedEffects =
        GamepadHapticEffectTypeBit(GamepadHapticEffectType::Dual_rumble);
    HLOG("DeviceAdded: '%s' rumbles through HID output reports", productName);
  } else {
    StaticMutexAutoLock hapticLock(sHapticRegistryMutex);
    HLOG("DeviceAdded: product='%s' vendor=%04x product=%04x; %zu "
         "haptics-capable GCController(s) currently known",
         productName, vendorId, productId, sHapticControllerNames.Length());
    supportedEffects = HapticEffectsForName(name);
    HLOG("DeviceAdded: supportedEffects=0x%x for '%s'", supportedEffects,
         productName);
  }

  nsTArray<GamepadButtonTypeOverride> buttonTypeOverrides;
  remapper->GetButtonTypeOverrides(buttonTypeOverrides);
  GamepadHandle handle = service->AddGamepad(
      buffer, remapper->GetMappingType(), remapper->GetButtonCount(),
      remapper->GetAxisCount(), 0, supportedEffects,
      remapper->GetLightIndicatorCount(), remapper->GetTouchEventCount(),
      buttonTypeOverrides);

  // Track every gamepad so the play path and RefreshHapticControllerNames can
  // recover its name. Re-check the registry under the lock after AddGamepad: a
  // GCController connect notification may have landed in the meantime, and we
  // must not miss enabling haptics for it.
  bool enableHapticsNow = false;
  {
    StaticMutexAutoLock hapticLock(sHapticRegistryMutex);
    if (supportedEffects == 0) {
      supportedEffects = HapticEffectsForName(name);
      enableHapticsNow = supportedEffects != 0;
    }
    HapticDevice hapticDevice{handle, nsCString(name), supportedEffects};
    if (hidRumble) {
      hapticDevice.mHIDDevice =
          CFTypeRefPtr<IOHIDDeviceRef>::WrapUnderGetRule(device);
      hapticDevice.mRemapper = remapper;
    }
    sHapticDevices.AppendElement(std::move(hapticDevice));
  }
  if (enableHapticsNow) {
    HLOG("DeviceAdded: enabling haptics post-add for '%s' (effects=0x%x)",
         productName, supportedEffects);
    service->SetGamepadHapticEffects(handle, supportedEffects);
  }

  nsTArray<GamepadLightIndicatorType> lightTypes;
  remapper->GetLightIndicators(lightTypes);
  for (uint32_t i = 0; i < lightTypes.Length(); ++i) {
    if (lightTypes[i] != GamepadLightIndicator::DefaultType()) {
      service->NewLightIndicatorTypeEvent(handle, i, lightTypes[i]);
    }
  }

  mGamepads[slot].mHandle = handle;
  mGamepads[slot].mInputReport.SetLength(remapper->GetMaxInputReportLength());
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
  MutexAutoLock lock(mGamepadsMutex);
  for (Gamepad& gamepad : mGamepads) {
    if (gamepad == device) {
      DiscardInputReports(device);

      const GamepadHandle removed = gamepad.mHandle;
      {
        StaticMutexAutoLock hapticLock(sHapticRegistryMutex);
        sHapticDevices.RemoveElementsBy(
            [&](const HapticDevice& d) { return d.mHandle == removed; });
      }
      // Stop any effect playing on the removed device (main thread).
      NS_DispatchToMainThread(
          NS_NewRunnableFunction("GamepadHapticDeviceRemoved", [removed] {
            ClearActiveHaptic(removed, GamepadHapticsResult::Preempted);
          }));

      service->RemoveGamepad(gamepad.mHandle);
      gamepad.clear();
      return;
    }
  }
}

void DarwinGamepadService::DiscardInputReports(IOHIDDeviceRef aDevice) {
  IOHIDDeviceRegisterInputReportCallback(aDevice, sDiscardedReport,
                                         sizeof(sDiscardedReport),
                                         ReportChangedCallback,
                                         &sInputReportContext);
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
  MOZ_RELEASE_ASSERT(report_len <= mRemapper->GetMaxInputReportLength());
  mRemapper->ProcessTouchData(mHandle, report, report_len);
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
      mIsRunning(false) {}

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

  // Register the wake source before the first poll, so a controller that
  // connects in between still starts the poll.  The first poll picks up
  // controllers that were already connected, and stops the timer again if
  // there are none.
  if (UseGameController()) {
    CFRunLoopSourceContext context = {};
    context.info = this;
    context.perform = GameControllerWakeCallback;
    CFRunLoopSourceRef source =
        CFRunLoopSourceCreate(kCFAllocatorDefault, 0, &context);
    CFRunLoopAddSource(CFRunLoopGetCurrent(), source, kCFRunLoopDefaultMode);
    {
      StaticMutexAutoLock lock(sGCWakeMutex);
      sGCWakeSource = source;
      sGCWakeRunLoop = CFRunLoopGetCurrent();
      CFRetain(sGCWakeRunLoop);
    }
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
// GameController input path (Xbox One/Series). Monitor-thread only. Reads the
// normalized GCExtendedGamepad profile straight into the W3C standard layout.
// ===========================================================================

static nsCString GCControllerName(GCController* aController) {
  return nsCString(aController.vendorName ? [aController.vendorName UTF8String]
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

  // Haptics capability is discovered on the main thread (the GameController
  // connect notification, via RefreshHapticControllerNames); read its cached
  // result here rather than touching the controller's haptics object off the
  // main thread. If the GCController hasn't been processed there yet, report no
  // effects now and let RefreshHapticControllerNames enable them once it
  // catches up (it scans sHapticDevices). This mirrors DeviceAdded.
  // Over USB, GameController accepts haptic patterns for Xbox controllers but
  // doesn't drive their motors, so don't report haptics for them at all.
  const bool hapticsUnsupported = aHIDDevice && aHIDDevice->usb;
  uint32_t supportedEffects = 0;
  if (!hapticsUnsupported) {
    StaticMutexAutoLock lock(sHapticRegistryMutex);
    supportedEffects = HapticEffectsForName(name);
  }

  GamepadHandle handle = service->AddGamepad(
      id.get(), GamepadMappingType::Standard, kStandardNumButtons,
      kStandardNumAxes, 0, supportedEffects, 0, 0);

  HLOG("GCGamepadAdded: '%s' added via GameController, supportedEffects=0x%x",
       name.get(), supportedEffects);

  bool enableHapticsNow = false;
  if (!hapticsUnsupported) {
    StaticMutexAutoLock lock(sHapticRegistryMutex);
    if (supportedEffects == 0) {
      supportedEffects = HapticEffectsForName(name);
      enableHapticsNow = supportedEffects != 0;
    }
    sHapticDevices.AppendElement(
        HapticDevice{handle, name, supportedEffects, aController});
  }
  if (enableHapticsNow) {
    service->SetGamepadHapticEffects(handle, supportedEffects);
  }

  GCGamepad pad;
  pad.controller = [aController retain];
  pad.handle = handle;
  pad.hidDevice = aHIDDevice ? aHIDDevice->device : nullptr;
  // Zero the cached state so the first poll emits any non-default input.
  for (uint32_t i = 0; i < kStandardNumButtons; i++) {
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

  {
    StaticMutexAutoLock lock(sHapticRegistryMutex);
    sHapticDevices.RemoveElementsBy(
        [&](const HapticDevice& d) { return d.mHandle == handle; });
  }
  // Stop any effect playing on the removed device (main thread).
  NS_DispatchToMainThread(
      NS_NewRunnableFunction("GCGamepadHapticRemoved", [handle] {
        ClearActiveHaptic(handle, GamepadHapticsResult::Preempted);
      }));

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

    // Add newly connected Xbox controllers. Series X|S also report the
    // "Xbox One" product category. The GCProductCategoryXboxOne constant is
    // macOS 12+, so compare the literal string (as Chrome does) to keep this
    // path working on macOS 11.
    for (GCController* controller in controllers) {
      if (controller.extendedGamepad == nil ||
          controller.productCategory == nil ||
          ![controller.productCategory isEqualToString:@"Xbox One"]) {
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
      bool pressed[kStandardNumButtons] = {};
      double value[kStandardNumButtons] = {};
      double axes[kStandardNumAxes] = {};
      if (GCExtendedGamepad* gamepad = pad.controller.extendedGamepad) {
        ReadExtendedGamepad(gamepad, pressed, value, axes);
      }
      for (uint32_t b = 0; b < kStandardNumButtons; b++) {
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
  static_cast<DarwinGamepadService*>(aInfo)->StartGameControllerPoll();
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
// macOS dual-rumble haptics (GameController + CoreHaptics). Main-thread only,
// except where it reads/writes the cross-thread registry under
// sHapticRegistryMutex. This file is NOT built with ARC, so ObjC objects are
// retained/released manually.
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

// One playing effect on a single gamepad. Main-thread only. Holds retained
// CoreHaptics objects released in the destructor (no ARC).
struct ActiveHaptic {
  GamepadHandle mHandle;
  uint64_t mToken = 0;
  CHHapticEngine* mLeftEngine = nil;
  CHHapticEngine* mRightEngine = nil;
  id<CHHapticPatternPlayer> mLeftPlayer = nil;
  id<CHHapticPatternPlayer> mRightPlayer = nil;
  // Trigger-locality engines (nil on controllers without trigger-rumble
  // support).
  CHHapticEngine* mLeftTriggerEngine = nil;
  CHHapticEngine* mRightTriggerEngine = nil;
  id<CHHapticPatternPlayer> mLeftTriggerPlayer = nil;
  id<CHHapticPatternPlayer> mRightTriggerPlayer = nil;
  // HID output-report rumble (HapticDevice::mHIDDevice).  mHIDRumbling is set
  // once the motors were turned on, so the destructor turns them off.
  CFTypeRefPtr<IOHIDDeviceRef> mHIDDevice;
  RefPtr<GamepadRemapper> mRemapper;
  bool mHIDRumbling = false;
  nsCOMPtr<nsITimer> mTimer;

  ~ActiveHaptic() {
    if (mTimer) {
      mTimer->Cancel();
    }
    if (mHIDRumbling) {
      WriteRumbleReport(mHIDDevice.get(), mRemapper, 0.0, 0.0);
    }
    if (@available(macOS 11.0, *)) {
      NSError* err = nil;
      if (mLeftPlayer) {
        [mLeftPlayer stopAtTime:0 error:&err];
        [mLeftPlayer release];
      }
      if (mRightPlayer) {
        [mRightPlayer stopAtTime:0 error:&err];
        [mRightPlayer release];
      }
      if (mLeftTriggerPlayer) {
        [mLeftTriggerPlayer stopAtTime:0 error:&err];
        [mLeftTriggerPlayer release];
      }
      if (mRightTriggerPlayer) {
        [mRightTriggerPlayer stopAtTime:0 error:&err];
        [mRightTriggerPlayer release];
      }
      if (mLeftEngine) {
        [mLeftEngine stopWithCompletionHandler:nil];
        [mLeftEngine release];
      }
      if (mRightEngine) {
        [mRightEngine stopWithCompletionHandler:nil];
        [mRightEngine release];
      }
      if (mLeftTriggerEngine) {
        [mLeftTriggerEngine stopWithCompletionHandler:nil];
        [mLeftTriggerEngine release];
      }
      if (mRightTriggerEngine) {
        [mRightTriggerEngine stopWithCompletionHandler:nil];
        [mRightTriggerEngine release];
      }
    }
  }
};

// Main-thread state.
static nsTArray<UniquePtr<ActiveHaptic>> sActiveHaptics;
static id sGCConnectObserver = nil;
static id sGCDisconnectObserver = nil;

// While Firefox is frontmost, pressing the Xbox button opens Launchpad (and
// holding it opens the app switcher) unless the app opts out, so content
// couldn't use it.  Opt out while gamepads are being monitored.  Main thread.
API_AVAILABLE(macos(11.0))
static void SetXboxHomeButtonSystemGestures(GCSystemGestureState aState) {
  MOZ_ASSERT(NS_IsMainThread());
  for (GCController* controller in [GCController controllers]) {
    if (![controller.productCategory isEqualToString:@"Xbox One"]) {
      continue;
    }
    if (GCControllerButtonInput* home = controller.extendedGamepad.buttonHome) {
      home.preferredSystemGestureState = aState;
    }
  }
}

// Recompute the haptics-capable controller name sets. Main thread.
API_AVAILABLE(macos(11.0))
static void RefreshHapticControllerNames() {
  MOZ_ASSERT(NS_IsMainThread());
  nsTArray<nsCString> names;
  nsTArray<nsCString> triggerNames;
  NSArray<GCController*>* controllers = [GCController controllers];
  HLOG("RefreshHapticControllerNames: GameController sees %lu controller(s)",
       (unsigned long)[controllers count]);
  for (GCController* controller in controllers) {
    const char* vendor =
        controller.vendorName ? [controller.vendorName UTF8String] : "(nil)";
    bool hasHaptics = controller.haptics != nil;
    HLOG("  GCController vendorName='%s' haptics=%s", vendor,
         hasHaptics ? "yes" : "NO");
    if (controller.haptics != nil && controller.vendorName != nil) {
      nsCString name([controller.vendorName UTF8String]);
      names.AppendElement(name);
      NSSet* locs = controller.haptics.supportedLocalities;
      if ([locs containsObject:GCHapticsLocalityLeftTrigger] &&
          [locs containsObject:GCHapticsLocalityRightTrigger]) {
        HLOG("  GCController '%s' supports trigger-rumble", vendor);
        triggerNames.AppendElement(name);
      }
    }
  }
  HLOG("RefreshHapticControllerNames: %zu haptics-capable, %zu trigger-capable",
       names.Length(), triggerNames.Length());

  // Enable haptics on any already-added gamepad whose GCController only just
  // became known (it lost the connect-ordering race in DeviceAdded). Collect
  // the handles + effects masks under the lock, then notify outside it to
  // avoid holding the registry lock across the platform-service call.
  struct EnableEntry {
    GamepadHandle mHandle;
    uint32_t mSupportedEffects;
  };
  nsTArray<EnableEntry> toEnable;
  {
    StaticMutexAutoLock lock(sHapticRegistryMutex);
    sHapticControllerNames = std::move(names);
    sTriggerCapableControllerNames = std::move(triggerNames);
    for (HapticDevice& device : sHapticDevices) {
      if (device.mSupportedEffects == 0) {
        uint32_t effects = HapticEffectsForName(device.mName);
        if (effects) {
          device.mSupportedEffects = effects;
          toEnable.AppendElement(EnableEntry{device.mHandle, effects});
        }
      }
    }
  }

  if (!toEnable.IsEmpty()) {
    RefPtr<GamepadPlatformService> service =
        GamepadPlatformService::GetParentService();
    if (service) {
      for (const EnableEntry& entry : toEnable) {
        HLOG("RefreshHapticControllerNames: enabling haptics post-add "
             "(effects=0x%x)",
             entry.mSupportedEffects);
        service->SetGamepadHapticEffects(entry.mHandle,
                                         entry.mSupportedEffects);
      }
    }
  }
}

// Stop and remove any effect playing on aHandle, resolving its promise with
// aResult. Main thread.
static void ClearActiveHaptic(GamepadHandle aHandle,
                              GamepadHapticsResult aResult) {
  MOZ_ASSERT(NS_IsMainThread());
  for (size_t i = 0; i < sActiveHaptics.Length(); i++) {
    if (sActiveHaptics[i]->mHandle == aHandle) {
      uint64_t token = sActiveHaptics[i]->mToken;
      sActiveHaptics.RemoveElementAt(i);  // destructor stops the engines
      ResolveHaptic(token, aResult);
      return;
    }
  }
}

// Build, start, and return a retained engine playing a continuous effect of
// aIntensity on aLocality; *aPlayerOut receives the retained player. Returns
// nil (and leaves *aPlayerOut nil) on zero intensity or any failure.
API_AVAILABLE(macos(11.0))
static CHHapticEngine* StartLocalityEngine(
    GCDeviceHaptics* aHaptics, GCHapticsLocality aLocality, double aIntensity,
    uint32_t aDurationMs, uint32_t aStartDelayMs,
    id<CHHapticPatternPlayer>* aPlayerOut) {
  *aPlayerOut = nil;
  if (aIntensity <= 0.0) {
    return nil;
  }
  CHHapticEngine* engine = [aHaptics createEngineWithLocality:aLocality];
  if (!engine) {
    HLOG("StartLocalityEngine: createEngineWithLocality returned nil");
    return nil;
  }
  [engine retain];

  NSError* err = nil;
  if (![engine startAndReturnError:&err]) {
    HLOG("StartLocalityEngine: startAndReturnError failed: %s",
         err ? [[err localizedDescription] UTF8String] : "(no error)");
    [engine release];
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
    HLOG("StartLocalityEngine: pattern creation failed: %s",
         err ? [[err localizedDescription] UTF8String] : "(no error)");
    [engine stopWithCompletionHandler:nil];
    [engine release];
    return nil;
  }
  id<CHHapticPatternPlayer> player = [engine createPlayerWithPattern:pattern
                                                               error:&err];
  if (!player) {
    HLOG("StartLocalityEngine: createPlayerWithPattern failed: %s",
         err ? [[err localizedDescription] UTF8String] : "(no error)");
    [engine stopWithCompletionHandler:nil];
    [engine release];
    return nil;
  }
  [player retain];
  if (![player startAtTime:0 error:&err]) {
    HLOG("StartLocalityEngine: player startAtTime failed: %s",
         err ? [[err localizedDescription] UTF8String] : "(no error)");
  } else {
    HLOG("StartLocalityEngine: started locality player, intensity=%.2f",
         aIntensity);
  }
  *aPlayerOut = player;
  return engine;
}

// Rumble a gamepad through HID output reports. Main thread.
static void PlayHIDRumble(GamepadHandle aHandle,
                          CFTypeRefPtr<IOHIDDeviceRef>&& aDevice,
                          RefPtr<GamepadRemapper>&& aRemapper,
                          double aStrongMagnitude, double aWeakMagnitude,
                          uint64_t aDuration, uint64_t aStartDelay,
                          uint64_t aToken) {
  ClearActiveHaptic(aHandle, GamepadHapticsResult::Preempted);

  const double strong = ClampHapticMagnitude(aStrongMagnitude);
  const double weak = ClampHapticMagnitude(aWeakMagnitude);
  const uint32_t durationMs =
      std::min<uint64_t>(aDuration, kMaxHapticDurationMs);
  const uint32_t startDelayMs =
      std::min<uint64_t>(aStartDelay, kMaxHapticDurationMs);
  HLOG("PlayHIDRumble: strong=%.2f weak=%.2f duration=%u startDelay=%u", strong,
       weak, durationMs, startDelayMs);

  auto active = std::make_unique<ActiveHaptic>();
  active->mHandle = aHandle;
  active->mToken = aToken;
  active->mHIDDevice = std::move(aDevice);
  active->mRemapper = std::move(aRemapper);

  auto complete = [aHandle](nsITimer*) {
    ClearActiveHaptic(aHandle, GamepadHapticsResult::Complete);
  };
  if (durationMs == 0 || startDelayMs == 0) {
    if (durationMs) {
      active->mHIDRumbling = true;
      WriteRumbleReport(active->mHIDDevice.get(), active->mRemapper, strong,
                        weak);
    }
    NS_NewTimerWithCallback(getter_AddRefs(active->mTimer), complete,
                            startDelayMs + durationMs, nsITimer::TYPE_ONE_SHOT,
                            "GamepadHapticMacHID"_ns);
  } else {
    NS_NewTimerWithCallback(
        getter_AddRefs(active->mTimer),
        [aHandle, strong, weak, durationMs, complete](nsITimer*) {
          for (UniquePtr<ActiveHaptic>& haptic : sActiveHaptics) {
            if (haptic->mHandle == aHandle) {
              haptic->mHIDRumbling = true;
              WriteRumbleReport(haptic->mHIDDevice.get(), haptic->mRemapper,
                                strong, weak);
              NS_NewTimerWithCallback(getter_AddRefs(haptic->mTimer), complete,
                                      durationMs, nsITimer::TYPE_ONE_SHOT,
                                      "GamepadHapticMacHID"_ns);
              return;
            }
          }
        },
        startDelayMs, nsITimer::TYPE_ONE_SHOT, "GamepadHapticMacHIDStart"_ns);
  }
  sActiveHaptics.AppendElement(std::move(active));
}

API_AVAILABLE(macos(11.0))
static void PlayGameControllerHaptic(GamepadHandle aHandle,
                                     const nsCString& aName,
                                     const void* aGCController,
                                     double aStrongMagnitude,
                                     double aWeakMagnitude, double aLeftTrigger,
                                     double aRightTrigger, uint64_t aDuration,
                                     uint64_t aStartDelay, uint64_t aToken) {
  // An IOKit-path gamepad can only be matched by name.  If several
  // connected controllers share it there is no telling which one this is,
  // so play nothing rather than rumble the wrong one.
  GCController* match = nil;
  bool ambiguous = false;
  if (!aName.IsEmpty()) {
    for (GCController* controller in [GCController controllers]) {
      if (controller.haptics == nil || controller.vendorName == nil) {
        continue;
      }
      if (aGCController) {
        if (controller == aGCController) {
          match = controller;
          break;
        }
      } else if (aName.Equals(
                     nsDependentCString([controller.vendorName UTF8String]))) {
        if (match) {
          ambiguous = true;
          match = nil;
          break;
        }
        match = controller;
      }
    }
  }
  HLOG("PlayHapticMainThread: handle name='%s' matchedController=%s "
       "ambiguous=%d strong=%.2f weak=%.2f leftTrigger=%.2f "
       "rightTrigger=%.2f duration=%llu startDelay=%llu",
       aName.IsEmpty() ? "(none)" : aName.get(), match ? "yes" : "NO",
       ambiguous, aStrongMagnitude, aWeakMagnitude, aLeftTrigger, aRightTrigger,
       (unsigned long long)aDuration, (unsigned long long)aStartDelay);
  if (!match) {
    ResolveHaptic(aToken, GamepadHapticsResult::Complete);
    return;
  }

  if (MOZ_LOG_TEST(gMacGamepadLog, mozilla::LogLevel::Debug)) {
    NSMutableString* localities = [NSMutableString string];
    for (GCHapticsLocality locality in match.haptics.supportedLocalities) {
      [localities appendFormat:@"%@ ", locality];
    }
    HLOG("PlayHapticMainThread: supportedLocalities=[ %s]",
         [localities UTF8String]);
  }

  // A new effect preempts whatever is currently playing on this gamepad.
  ClearActiveHaptic(aHandle, GamepadHapticsResult::Preempted);

  const double strong = ClampHapticMagnitude(aStrongMagnitude);
  const double weak = ClampHapticMagnitude(aWeakMagnitude);
  const uint32_t durationMs =
      std::min<uint64_t>(aDuration, kMaxHapticDurationMs);
  const uint32_t startDelayMs =
      std::min<uint64_t>(aStartDelay, kMaxHapticDurationMs);

  auto active = std::make_unique<ActiveHaptic>();
  active->mHandle = aHandle;
  active->mToken = aToken;
  active->mLeftEngine =
      StartLocalityEngine(match.haptics, GCHapticsLocalityLeftHandle, strong,
                          durationMs, startDelayMs, &active->mLeftPlayer);
  active->mRightEngine =
      StartLocalityEngine(match.haptics, GCHapticsLocalityRightHandle, weak,
                          durationMs, startDelayMs, &active->mRightPlayer);

  // Trigger-locality engines: only available on Xbox One/Series controllers
  // whose GCDeviceHaptics reports both trigger localities.
  NSSet* locs = match.haptics.supportedLocalities;
  if ([locs containsObject:GCHapticsLocalityLeftTrigger] &&
      [locs containsObject:GCHapticsLocalityRightTrigger]) {
    const double leftTrigger = ClampHapticMagnitude(aLeftTrigger);
    const double rightTrigger = ClampHapticMagnitude(aRightTrigger);
    active->mLeftTriggerEngine = StartLocalityEngine(
        match.haptics, GCHapticsLocalityLeftTrigger, leftTrigger, durationMs,
        startDelayMs, &active->mLeftTriggerPlayer);
    active->mRightTriggerEngine = StartLocalityEngine(
        match.haptics, GCHapticsLocalityRightTrigger, rightTrigger, durationMs,
        startDelayMs, &active->mRightTriggerPlayer);
  }

  // CoreHaptics emits no completion event, so a timer is the single source of
  // truth for resolving the promise (mirrors the Windows/Linux backends).
  NS_NewTimerWithCallback(
      getter_AddRefs(active->mTimer),
      [aHandle](nsITimer*) {
        MOZ_ASSERT(NS_IsMainThread());
        ClearActiveHaptic(aHandle, GamepadHapticsResult::Complete);
      },
      startDelayMs + durationMs, nsITimer::TYPE_ONE_SHOT,
      "GamepadHapticMac"_ns);

  sActiveHaptics.AppendElement(std::move(active));
}

static void PlayHapticMainThread(GamepadHandle aHandle, double aStrongMagnitude,
                                 double aWeakMagnitude, double aLeftTrigger,
                                 double aRightTrigger, uint64_t aDuration,
                                 uint64_t aStartDelay, uint64_t aToken) {
  MOZ_ASSERT(NS_IsMainThread());
  nsCString name;
  const void* gcController = nullptr;
  CFTypeRefPtr<IOHIDDeviceRef> hidDevice;
  RefPtr<GamepadRemapper> remapper;
  {
    StaticMutexAutoLock lock(sHapticRegistryMutex);
    for (const HapticDevice& device : sHapticDevices) {
      if (device.mHandle == aHandle) {
        name = device.mName;
        gcController = device.mGCController;
        hidDevice = device.mHIDDevice;
        remapper = device.mRemapper;
        break;
      }
    }
  }

  if (hidDevice) {
    PlayHIDRumble(aHandle, std::move(hidDevice), std::move(remapper),
                  aStrongMagnitude, aWeakMagnitude, aDuration, aStartDelay,
                  aToken);
    return;
  }

  if (@available(macOS 11.0, *)) {
    PlayGameControllerHaptic(aHandle, name, gcController, aStrongMagnitude,
                             aWeakMagnitude, aLeftTrigger, aRightTrigger,
                             aDuration, aStartDelay, aToken);
    return;
  }
  ResolveHaptic(aToken, GamepadHapticsResult::Complete);
}

static void StopHapticMainThread(GamepadHandle aHandle, uint64_t aToken) {
  MOZ_ASSERT(NS_IsMainThread());
  // Stop the playing effect (resolving it "preempted")...
  ClearActiveHaptic(aHandle, GamepadHapticsResult::Preempted);
  // ...then resolve reset()'s own promise.
  ResolveHaptic(aToken, GamepadHapticsResult::Complete);
}

// Start observing GCController connect/disconnect. Main thread.
static void InitHapticRegistry() {
  MOZ_ASSERT(NS_IsMainThread());
  HLOG("InitHapticRegistry");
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
                  // A notification queued before ShutdownHapticRegistry()
                  // removed the observer can still be delivered.
                  if (!sGCConnectObserver) {
                    return;
                  }
                  RefreshHapticControllerNames();
                  SetXboxHomeButtonSystemGestures(GCSystemGestureStateDisabled);
                  WakeGameControllerPoll();
                }] retain];
    sGCDisconnectObserver =
        [[nc addObserverForName:GCControllerDidDisconnectNotification
                         object:nil
                          queue:[NSOperationQueue mainQueue]
                     usingBlock:^(NSNotification*) {
                       if (!sGCDisconnectObserver) {
                         return;
                       }
                       RefreshHapticControllerNames();
                     }] retain];
    RefreshHapticControllerNames();
    SetXboxHomeButtonSystemGestures(GCSystemGestureStateDisabled);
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

// Stop any active effects and the GCController observers. Main thread.
static void ShutdownHapticRegistry() {
  MOZ_ASSERT(NS_IsMainThread());
  sActiveHaptics.Clear();
  if (@available(macOS 11.0, *)) {
    SetXboxHomeButtonSystemGestures(GCSystemGestureStateEnabled);
  }
  if (@available(macOS 11.3, *)) {
    GCController.shouldMonitorBackgroundEvents = NO;
  }
  if (sGCConnectObserver || sGCDisconnectObserver) {
    NSNotificationCenter* nc = [NSNotificationCenter defaultCenter];
    if (sGCConnectObserver) {
      [nc removeObserver:sGCConnectObserver];
      [sGCConnectObserver release];
      sGCConnectObserver = nil;
    }
    if (sGCDisconnectObserver) {
      [nc removeObserver:sGCDisconnectObserver];
      [sGCDisconnectObserver release];
      sGCDisconnectObserver = nil;
    }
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

  NS_DispatchToMainThread(NS_NewRunnableFunction("InitGamepadHapticRegistry",
                                                 [] { InitHapticRegistry(); }));
}

void StopGamepadMonitoring() {
  ::mozilla::ipc::AssertIsOnBackgroundThread();
  if (!gService) {
    return;
  }

  // Clear the registry now rather than in ShutdownHapticRegistry(): if
  // monitoring restarts before that runnable runs, the new monitor thread may
  // already have registered its gamepads.
  {
    StaticMutexAutoLock lock(sHapticRegistryMutex);
    sHapticControllerNames.Clear();
    sTriggerCapableControllerNames.Clear();
    sHapticDevices.Clear();
  }
  NS_DispatchToMainThread(NS_NewRunnableFunction(
      "ShutdownGamepadHapticRegistry", [] { ShutdownHapticRegistry(); }));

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

// The handle and index are only used to look up the device on the main thread;
// they never index memory, so they are untainted here. They must be untainted
// before capture because Tainted<> cannot be copied into a lambda.  Trigger
// magnitudes only apply to trigger-rumble, so they are zeroed for dual-rumble.
void PlayGamepadHapticEffect(const Tainted<GamepadHandle>& aHandle,
                             const Tainted<uint32_t>& aHapticIndex,
                             GamepadHapticEffectType aEffectType,
                             uint64_t aDuration, uint64_t aStartDelay,
                             double aStrongMagnitude, double aWeakMagnitude,
                             double aLeftTrigger, double aRightTrigger,
                             uint64_t aToken) {
  const GamepadHandle handle = MOZ_NO_VALIDATE(
      aHandle, "Only used for a device lookup on the main thread.");
  const uint32_t hapticIndex = MOZ_NO_VALIDATE(
      aHapticIndex, "Only used to reject non-zero actuator indices.");
  if (aEffectType != GamepadHapticEffectType::Trigger_rumble) {
    aLeftTrigger = 0.0;
    aRightTrigger = 0.0;
  }
  NS_DispatchToMainThread(NS_NewRunnableFunction(
      "PlayGamepadHapticEffect",
      [handle, hapticIndex, aDuration, aStartDelay, aStrongMagnitude,
       aWeakMagnitude, aLeftTrigger, aRightTrigger, aToken] {
        // A standard gamepad exposes a single haptic actuator, at index 0.
        if (hapticIndex != 0) {
          ResolveHaptic(aToken, GamepadHapticsResult::Complete);
          return;
        }
        PlayHapticMainThread(handle, aStrongMagnitude, aWeakMagnitude,
                             aLeftTrigger, aRightTrigger, aDuration,
                             aStartDelay, aToken);
      }));
}

void StopGamepadHapticEffect(const Tainted<GamepadHandle>& aHandle,
                             const Tainted<uint32_t>&, uint64_t aToken) {
  const GamepadHandle handle = MOZ_NO_VALIDATE(
      aHandle, "Only used for a device lookup on the main thread.");
  NS_DispatchToMainThread(NS_NewRunnableFunction(
      "StopGamepadHapticEffect",
      [handle, aToken] { StopHapticMainThread(handle, aToken); }));
}

}  // namespace dom
}  // namespace mozilla
