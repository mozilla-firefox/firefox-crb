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
#include <vector>

#include "CFTypeRefPtr.h"
#include "mozilla/Atomics.h"
#include "mozilla/Mutex.h"
#include "mozilla/Sprintf.h"
#include "mozilla/StaticMutex.h"
#include "mozilla/Tainting.h"
#include "mozilla/UniquePtr.h"
#include "mozilla/dom/GamepadHandle.h"
#include "mozilla/dom/GamepadMonitoring.h"
#include "mozilla/dom/GamepadPlatformService.h"
#include "mozilla/dom/GamepadRemapping.h"
#include "mozilla/ipc/BackgroundParent.h"
#include "nsComponentManagerUtils.h"
#include "nsITimer.h"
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
  // Whether we have already reported a haptic actuator for this gamepad. Starts
  // false when the GCController lost the connect-ordering race; flipped true
  // once RefreshHapticControllerNames matches it and enables haptics.
  bool mHasHaptics;
};
static StaticMutex sHapticRegistryMutex;
// vendorName of every connected GCController that currently advertises haptics.
static nsTArray<nsCString> sHapticControllerNames
    MOZ_GUARDED_BY(sHapticRegistryMutex);
// Every added gamepad and its product name, so the main-thread play path can
// recover the product name (hence the GCController) from a GamepadHandle, and
// so RefreshHapticControllerNames can enable haptics on a gamepad whose
// GCController showed up after it was added.
static nsTArray<HapticDevice> sHapticDevices
    MOZ_GUARDED_BY(sHapticRegistryMutex);

// Defined with the rest of the haptics code below; used by DeviceRemoved.
static void ClearActiveHaptic(GamepadHandle aHandle,
                              GamepadHapticsResult aResult);

struct GamepadInputReportContext {
  DarwinGamepadService* service;
  size_t gamepadSlot;
};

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
  UniquePtr<GamepadInputReportContext> mInputReportContext;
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

  static void DeviceAddedCallback(void* data, IOReturn result, void* sender,
                                  IOHIDDeviceRef device);
  static void DeviceRemovedCallback(void* data, IOReturn result, void* sender,
                                    IOHIDDeviceRef device);
  static void InputValueChangedCallback(void* data, IOReturn result,
                                        void* sender, IOHIDValueRef newValue);

  void DeviceAdded(IOHIDDeviceRef device);
  void DeviceRemoved(IOHIDDeviceRef device);
  void InputValueChanged(IOHIDValueRef value);
  void StartupInternal();
  void RunEventLoopOnce();

 public:
  DarwinGamepadService();
  ~DarwinGamepadService();

  static void ReportChangedCallback(void* context, IOReturn result,
                                    void* sender, IOHIDReportType report_type,
                                    uint32_t report_id, uint8_t* report,
                                    CFIndex report_length);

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

void DarwinGamepadService::DeviceAdded(IOHIDDeviceRef device) {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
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

  // Report dual-rumble when a haptics-capable GCController with this product
  // name is connected (the main-thread registry below; macOS 11+ only). If the
  // GCController hasn't been seen yet (connect-ordering race), we report no
  // effects here and RefreshHapticControllerNames enables them later once
  // GameController catches up (see SetGamepadHapticEffects).
  nsDependentCString name(productName);
  uint32_t supportedHapticEffects = 0;
  {
    StaticMutexAutoLock hapticLock(sHapticRegistryMutex);
    HLOG("DeviceAdded: product='%s' vendor=%04x product=%04x; %zu "
         "haptics-capable GCController(s) currently known",
         productName, vendorId, productId, sHapticControllerNames.Length());
    for (const nsCString& candidate : sHapticControllerNames) {
      HLOG("  candidate GCController.vendorName='%s'%s", candidate.get(),
           candidate.Equals(name) ? " [MATCH]" : "");
      if (candidate.Equals(name)) {
        supportedHapticEffects =
            GamepadHapticEffectTypeBit(GamepadHapticEffectType::Dual_rumble);
        break;
      }
    }
    HLOG("DeviceAdded: supportedHapticEffects=0x%x for '%s'",
         supportedHapticEffects, productName);
  }

  GamepadHandle handle = service->AddGamepad(
      buffer, remapper->GetMappingType(), remapper->GetButtonCount(),
      remapper->GetAxisCount(), 0, supportedHapticEffects,
      remapper->GetLightIndicatorCount(), remapper->GetTouchEventCount());

  // Track every gamepad so the play path and RefreshHapticControllerNames can
  // recover its name. Re-check the registry under the lock after AddGamepad: a
  // GCController connect notification may have landed in the meantime, and we
  // must not miss enabling haptics for it.
  bool enableHapticsNow = false;
  {
    StaticMutexAutoLock hapticLock(sHapticRegistryMutex);
    bool hasHaptics = supportedHapticEffects != 0;
    if (!hasHaptics) {
      for (const nsCString& candidate : sHapticControllerNames) {
        if (candidate.Equals(name)) {
          hasHaptics = true;
          enableHapticsNow = true;
          break;
        }
      }
    }
    sHapticDevices.AppendElement(
        HapticDevice{handle, nsCString(name), hasHaptics});
  }
  if (enableHapticsNow) {
    HLOG("DeviceAdded: enabling haptics post-add for '%s'", productName);
    service->SetGamepadHapticEffects(
        handle,
        GamepadHapticEffectTypeBit(GamepadHapticEffectType::Dual_rumble));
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
  mGamepads[slot].mInputReportContext = UniquePtr<GamepadInputReportContext>(
      new GamepadInputReportContext{this, slot});
  mGamepads[slot].mRemapper = remapper.forget();

  IOHIDDeviceRegisterInputReportCallback(
      device, mGamepads[slot].mInputReport.Elements(),
      mGamepads[slot].mInputReport.Length(), ReportChangedCallback,
      mGamepads[slot].mInputReportContext.get());
}

void DarwinGamepadService::DeviceRemoved(IOHIDDeviceRef device) {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
    return;
  }
  // Same reasoning as DeviceAdded: holding the lock through
  // IOHIDDeviceRegisterInputReportCallback (the unregister call) is safe
  // because ReportChangedCallback only runs from within CFRunLoopRunInMode on
  // the monitor thread, which is not running while DeviceRemoved executes.
  MutexAutoLock lock(mGamepadsMutex);
  for (Gamepad& gamepad : mGamepads) {
    if (gamepad == device) {
      IOHIDDeviceRegisterInputReportCallback(
          device, gamepad.mInputReport.Elements(), 0, nullptr,
          gamepad.mInputReportContext.get());

      gamepad.mInputReportContext.reset();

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

// Replace context to be Gamepad.
void DarwinGamepadService::ReportChangedCallback(
    void* context, IOReturn result, void* sender, IOHIDReportType report_type,
    uint32_t report_id, uint8_t* report, CFIndex report_length) {
  if (context && report_type == kIOHIDReportTypeInput && report_length) {
    auto reportContext = static_cast<GamepadInputReportContext*>(context);
    DarwinGamepadService* service = reportContext->service;
    MutexAutoLock lock(service->mGamepadsMutex);
    service->mGamepads[reportContext->gamepadSlot].ReportChanged(report,
                                                                 report_length);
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

  mIsRunning = true;
  RunEventLoopOnce();
}

void DarwinGamepadService::Startup() {
  mBackgroundThread = NS_GetCurrentThread();
  (void)NS_NewNamedThread("Gamepad", getter_AddRefs(mMonitorThread),
                          new DarwinGamepadServiceStartupRunnable(this));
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
  std::vector<uint8_t> report;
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
                             report.data(), report.size());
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

// One playing effect on a single gamepad. Main-thread only. Holds retained
// CoreHaptics objects released in the destructor (no ARC).
struct ActiveHaptic {
  GamepadHandle mHandle;
  uint64_t mToken = 0;
  CHHapticEngine* mLeftEngine = nil;
  CHHapticEngine* mRightEngine = nil;
  id<CHHapticPatternPlayer> mLeftPlayer = nil;
  id<CHHapticPatternPlayer> mRightPlayer = nil;
  nsCOMPtr<nsITimer> mTimer;

  ~ActiveHaptic() {
    if (mTimer) {
      mTimer->Cancel();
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
      if (mLeftEngine) {
        [mLeftEngine stopWithCompletionHandler:nil];
        [mLeftEngine release];
      }
      if (mRightEngine) {
        [mRightEngine stopWithCompletionHandler:nil];
        [mRightEngine release];
      }
    }
  }
};

// Main-thread state.
static nsTArray<UniquePtr<ActiveHaptic>> sActiveHaptics;
static id sGCConnectObserver = nil;
static id sGCDisconnectObserver = nil;

// Recompute the haptics-capable controller name set. Main thread.
API_AVAILABLE(macos(11.0))
static void RefreshHapticControllerNames() {
  MOZ_ASSERT(NS_IsMainThread());
  nsTArray<nsCString> names;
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
      names.AppendElement(nsCString([controller.vendorName UTF8String]));
    }
  }
  HLOG("RefreshHapticControllerNames: %zu haptics-capable name(s) recorded",
       names.Length());

  // Enable haptics on any already-added gamepad whose GCController only just
  // became known (it lost the connect-ordering race in DeviceAdded). Collect
  // the handles under the lock, then notify outside it to avoid holding the
  // registry lock across the platform-service call.
  nsTArray<GamepadHandle> toEnable;
  {
    StaticMutexAutoLock lock(sHapticRegistryMutex);
    sHapticControllerNames = std::move(names);
    for (HapticDevice& device : sHapticDevices) {
      if (!device.mHasHaptics &&
          sHapticControllerNames.Contains(device.mName)) {
        device.mHasHaptics = true;
        toEnable.AppendElement(device.mHandle);
      }
    }
  }

  if (!toEnable.IsEmpty()) {
    RefPtr<GamepadPlatformService> service =
        GamepadPlatformService::GetParentService();
    if (service) {
      for (const GamepadHandle& handle : toEnable) {
        HLOG("RefreshHapticControllerNames: enabling haptics post-add");
        service->SetGamepadHapticEffects(
            handle,
            GamepadHapticEffectTypeBit(GamepadHapticEffectType::Dual_rumble));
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

API_AVAILABLE(macos(11.0))
static void PlayGameControllerHaptic(GamepadHandle aHandle,
                                     double aStrongMagnitude,
                                     double aWeakMagnitude, uint64_t aDuration,
                                     uint64_t aStartDelay, uint64_t aToken) {
  nsCString name;
  {
    StaticMutexAutoLock lock(sHapticRegistryMutex);
    for (const HapticDevice& device : sHapticDevices) {
      if (device.mHandle == aHandle) {
        name = device.mName;
        break;
      }
    }
  }

  GCController* match = nil;
  if (!name.IsEmpty()) {
    for (GCController* controller in [GCController controllers]) {
      if (controller.haptics != nil && controller.vendorName != nil &&
          name.Equals(nsDependentCString([controller.vendorName UTF8String]))) {
        match = controller;
        break;
      }
    }
  }
  HLOG("PlayHapticMainThread: handle name='%s' matchedController=%s "
       "strong=%.2f weak=%.2f duration=%llu startDelay=%llu",
       name.IsEmpty() ? "(none)" : name.get(), match ? "yes" : "NO",
       aStrongMagnitude, aWeakMagnitude, (unsigned long long)aDuration,
       (unsigned long long)aStartDelay);
  if (!match) {
    ResolveHaptic(aToken, GamepadHapticsResult::Complete);
    return;
  }

  if (MOZ_LOG_TEST(gMacGamepadLog, mozilla::LogLevel::Debug)) {
    NSMutableString* localities = [NSMutableString string];
    for (GCHapticsLocality locality in match.haptics.supportedLocalities) {
      [localities appendFormat:@"%@ ", locality];
    }
    HLOG("PlayHapticMainThread: supportedLocalities=[ %s]; using LeftHandle "
         "(strong) + RightHandle (weak)",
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
                                 double aWeakMagnitude, uint64_t aDuration,
                                 uint64_t aStartDelay, uint64_t aToken) {
  MOZ_ASSERT(NS_IsMainThread());
  if (@available(macOS 11.0, *)) {
    PlayGameControllerHaptic(aHandle, aStrongMagnitude, aWeakMagnitude,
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
    sGCConnectObserver =
        [[nc addObserverForName:GCControllerDidConnectNotification
                         object:nil
                          queue:[NSOperationQueue mainQueue]
                     usingBlock:^(NSNotification*) {
                       RefreshHapticControllerNames();
                     }] retain];
    sGCDisconnectObserver =
        [[nc addObserverForName:GCControllerDidDisconnectNotification
                         object:nil
                          queue:[NSOperationQueue mainQueue]
                     usingBlock:^(NSNotification*) {
                       RefreshHapticControllerNames();
                     }] retain];
    RefreshHapticControllerNames();
  }
}

// Stop any active effects and the GCController observers. Main thread.
static void ShutdownHapticRegistry() {
  MOZ_ASSERT(NS_IsMainThread());
  sActiveHaptics.Clear();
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
// before capture because Tainted<> cannot be copied into a lambda. Only
// dual-rumble is supported, so aEffectType is ignored.
void PlayGamepadHapticEffect(const Tainted<GamepadHandle>& aHandle,
                             const Tainted<uint32_t>& aHapticIndex,
                             GamepadHapticEffectType, uint64_t aDuration,
                             uint64_t aStartDelay, double aStrongMagnitude,
                             double aWeakMagnitude, uint64_t aToken) {
  const GamepadHandle handle = MOZ_NO_VALIDATE(
      aHandle, "Only used for a device lookup on the main thread.");
  const uint32_t hapticIndex = MOZ_NO_VALIDATE(
      aHapticIndex, "Only used to reject non-zero actuator indices.");
  NS_DispatchToMainThread(NS_NewRunnableFunction(
      "PlayGamepadHapticEffect", [handle, hapticIndex, aDuration, aStartDelay,
                                  aStrongMagnitude, aWeakMagnitude, aToken] {
        // A standard gamepad exposes a single haptic actuator, at index 0.
        if (hapticIndex != 0) {
          ResolveHaptic(aToken, GamepadHapticsResult::Complete);
          return;
        }
        PlayHapticMainThread(handle, aStrongMagnitude, aWeakMagnitude,
                             aDuration, aStartDelay, aToken);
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
