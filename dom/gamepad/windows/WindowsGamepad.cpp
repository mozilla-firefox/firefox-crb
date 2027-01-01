/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include <algorithm>
#include <cstddef>

#ifndef UNICODE
#  define UNICODE
#endif
// clang-format off
#include <windows.h>
#include <cfgmgr32.h>
#include <hidsdi.h>
#include <initguid.h>
#include <devpkey.h>
#include <stdio.h>
#include <xinput.h>
// clang-format on

#include "Gamepad.h"
#include "mozilla/Logging.h"
#include "mozilla/dom/GamepadMonitoring.h"
#include "mozilla/dom/GamepadPlatformService.h"
#include "mozilla/dom/GamepadRemapping.h"
#include "mozilla/ipc/BackgroundParent.h"
#include "nsITimer.h"
#include "nsPrintfCString.h"
#include "nsString.h"
#include "nsTArray.h"
#include "nsThreadUtils.h"
#include "nsWindowsHelpers.h"

// Windows.Gaming.Input (WinRT) drives Xbox-class controllers on clang-cl
// builds. The WinRT headers are not available under MinGW, which keeps using
// the classic XInput path (and never advertises trigger-rumble).
#ifndef __MINGW32__
#  define MOZ_GAMEPAD_HAS_WGI 1
// clang-format off
#  include <windows.gaming.input.h>
#  include <wrl.h>
// clang-format on
#  include "mozilla/mscom/Utils.h"
#endif

namespace {

using namespace mozilla;
using namespace mozilla::dom;

// Enable with MOZ_LOG="WindowsGamepad:4".
static mozilla::LazyLogModule gWindowsGamepadLog("WindowsGamepad");
#define GLOG(args) MOZ_LOG(gWindowsGamepadLog, mozilla::LogLevel::Debug, args)

#ifdef MOZ_GAMEPAD_HAS_WGI
namespace WGI = ABI::Windows::Gaming::Input;
using ABI::Windows::Foundation::GetActivationFactory;
using ABI::Windows::Foundation::IEventHandler;
using ABI::Windows::Foundation::Collections::IVectorView;
using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;
using Microsoft::WRL::Wrappers::HString;
using Microsoft::WRL::Wrappers::HStringReference;
#endif

// USB HID usage tables, page 1, 0x30 = X
const uint32_t kAxisMinimumUsageNumber = 0x30;
// USB HID usage tables, page 1 (Hat switch)
const uint32_t kAxesLengthCap = 16;

// USB HID usage tables
const uint32_t kDesktopUsagePage = 0x1;
const uint32_t kSimUsagePage = 0x2;
const uint32_t kButtonUsagePage = 0x9;
const uint32_t kConsumerUsagePage = 0xC;
const uint32_t kAcceleratorUsage = 0xC4;
const uint32_t kBrakeUsage = 0xC5;
const uint32_t kHatSwitchUsage = 0x39;
const uint32_t kHomeUsage = 0x223;
const uint32_t kBackUsage = 0x224;
// Accelerator and Brake are indexed like the macOS backend does, which is what
// the remappers expect for them.
const uint32_t kSimAxesLengthCap = kBrakeUsage - kAxisMinimumUsageNumber + 1;

// Multiple devices-changed notifications can be sent when a device
// is connected, because USB devices consist of multiple logical devices.
// Therefore, we wait a bit after receiving one before looking for
// device changes.
const uint32_t kDevicesChangedStableDelay = 200;
// Both DirectInput and XInput are polling-driven here,
// so we need to poll it periodically.
// 4ms, or 250 Hz, is consistent with Chrome's gamepad implementation.
const uint32_t kWindowsGamepadPollInterval = 4;

// The Guide button is read from XInput, whose XInputGetState is comparatively
// expensive; poll it only every Nth input tick (~32ms at 250Hz), which is well
// within acceptable latency for that button.
const uint32_t kGuidePollInterval = 8;

const UINT kRawInputError = (UINT)-1;

// In XInputGetState, we can't get the state of Xbox Guide button.
// We need to go through the undocumented XInputGetStateEx method
// to get that button's state.
const LPCSTR kXInputGetStateExOrdinal = (LPCSTR)100;
// Bitmask for the Guide button in XInputGamepadEx.wButtons.
const int XINPUT_GAMEPAD_Guide = 0x0400;

#ifndef XUSER_MAX_COUNT
#  define XUSER_MAX_COUNT 4
#endif

const struct {
  int usagePage;
  int usage;
} kUsagePages[] = {
    // USB HID usage tables, page 1
    {kDesktopUsagePage, 4},  // Joystick
    {kDesktopUsagePage, 5}   // Gamepad
};

const struct {
  WORD button;
  int mapped;
} kXIButtonMap[] = {{XINPUT_GAMEPAD_DPAD_UP, 12},
                    {XINPUT_GAMEPAD_DPAD_DOWN, 13},
                    {XINPUT_GAMEPAD_DPAD_LEFT, 14},
                    {XINPUT_GAMEPAD_DPAD_RIGHT, 15},
                    {XINPUT_GAMEPAD_START, 9},
                    {XINPUT_GAMEPAD_BACK, 8},
                    {XINPUT_GAMEPAD_LEFT_THUMB, 10},
                    {XINPUT_GAMEPAD_RIGHT_THUMB, 11},
                    {XINPUT_GAMEPAD_LEFT_SHOULDER, 4},
                    {XINPUT_GAMEPAD_RIGHT_SHOULDER, 5},
                    {XINPUT_GAMEPAD_Guide, 16},
                    {XINPUT_GAMEPAD_A, 0},
                    {XINPUT_GAMEPAD_B, 1},
                    {XINPUT_GAMEPAD_X, 2},
                    {XINPUT_GAMEPAD_Y, 3}};
const size_t kNumMappings = std::size(kXIButtonMap);

#ifdef MOZ_GAMEPAD_HAS_WGI
// Maps Windows.Gaming.Input digital buttons to Standard Gamepad button indices.
// The triggers (indices 6 and 7) and the Guide button (index 16) are not part
// of this table; they are handled separately.
const struct {
  WGI::GamepadButtons mask;
  int mapped;
} kWGIButtonMap[] = {
    {WGI::GamepadButtons_A, 0},
    {WGI::GamepadButtons_B, 1},
    {WGI::GamepadButtons_X, 2},
    {WGI::GamepadButtons_Y, 3},
    {WGI::GamepadButtons_LeftShoulder, 4},
    {WGI::GamepadButtons_RightShoulder, 5},
    {WGI::GamepadButtons_View, 8},
    {WGI::GamepadButtons_Menu, 9},
    {WGI::GamepadButtons_LeftThumbstick, 10},
    {WGI::GamepadButtons_RightThumbstick, 11},
    {WGI::GamepadButtons_DPadUp, 12},
    {WGI::GamepadButtons_DPadDown, 13},
    {WGI::GamepadButtons_DPadLeft, 14},
    {WGI::GamepadButtons_DPadRight, 15},
};
#endif

enum GamepadType {
  kNoGamepad = 0,
  kRawInputGamepad,
  kXInputGamepad,
  kWGIGamepad
};

class WindowsGamepadService;
// This pointer holds a windows gamepad backend service,
// it will be created and destroyed by background thread and
// used by gMonitorThread
WindowsGamepadService* MOZ_NON_OWNING_REF gService = nullptr;
constinit nsCOMPtr<nsIThread> gMonitorThread;
static bool sIsShutdown = false;

class Gamepad {
 public:
  GamepadType type;

  // Handle to raw input device
  HANDLE handle;

  // XInput Index of the user's controller. Passed to XInputGetState.
  DWORD userIndex;

  // Last-known state of the controller.
  XINPUT_STATE state;

  // Handle from the GamepadService
  GamepadHandle gamepadHandle;

  // Information about the physical device.
  unsigned numAxes;
  unsigned numButtons;

  // USB vendor/product id (raw-input devices), used to recognize controllers
  // that need custom report handling.
  uint16_t vendorId = 0;
  uint16_t productId = 0;
  // A Switch Pro or a clone of one, which may send the 0x30 full report.
  bool isSwitchPro = false;

  nsTArray<bool> buttons;
  struct axisValue {
    HIDP_VALUE_CAPS caps;
    double value;
    bool active;

    axisValue() : value(0.0f), active(false) {}
    explicit axisValue(const HIDP_VALUE_CAPS& aCaps)
        : caps(aCaps), value(0.0f), active(true) {}
  };
  nsTArray<axisValue> axes;

  RefPtr<GamepadRemapper> remapper;

  // Haptics. mHapticTimer drives the optional startDelay phase followed by the
  // effect duration; mActiveHapticToken is the deferred-result token of the
  // playing effect (kNoHapticToken for a legacy pulse()). Magnitudes are stored
  // normalized to [0, 1] and converted to the backend's units when applied.
  nsCOMPtr<nsITimer> mHapticTimer;
  uint64_t mActiveHapticToken = 0;
  bool mHasActiveHaptic = false;
  bool mHapticMotorsOn = false;
  double mHapticStrong = 0.0;
  double mHapticWeak = 0.0;
  // Trigger-rumble magnitudes; only applied by the WGI backend.
  double mHapticLeftTrigger = 0.0;
  double mHapticRightTrigger = 0.0;
  uint32_t mHapticDurationMs = 0;

#ifdef MOZ_GAMEPAD_HAS_WGI
  // Windows.Gaming.Input device (kWGIGamepad only) and its last-seen reading,
  // used to diff input state between polls. The Guide button is not part of a
  // WGI reading, so it is polled from XInput (see PollWGIGuideButton) and
  // its last state tracked separately.
  ComPtr<WGI::IGamepad> wgiGamepad;
  WGI::GamepadReading wgiLastReading = {};
  bool wgiLastGuide = false;
#endif

  // Used during rescan to find devices that were disconnected.
  bool present;

  Gamepad(uint32_t aNumAxes, uint32_t aNumButtons, GamepadType aType)
      : type(aType), numAxes(aNumAxes), numButtons(aNumButtons), present(true) {
    buttons.SetLength(numButtons);
    axes.SetLength(numAxes);
  }

 private:
  Gamepad() = default;
};

// Drop this in favor of decltype when we require a new enough SDK.
using XInputEnable_func = void(WINAPI*)(BOOL);

// RAII class to wrap loading the XInput DLL
class XInputLoader {
 public:
  XInputLoader()
      : module(nullptr),
        mXInputGetState(nullptr),
        mXInputSetState(nullptr),
        mXInputEnable(nullptr) {
    // xinput1_4.dll exists on Windows 8
    // xinput9_1_0.dll exists on Windows 7 and Vista
    // xinput1_3.dll shipped with the DirectX SDK
    const wchar_t* dlls[] = {L"xinput1_4.dll", L"xinput9_1_0.dll",
                             L"xinput1_3.dll"};
    const size_t kNumDLLs = std::size(dlls);
    for (size_t i = 0; i < kNumDLLs; ++i) {
      module = LoadLibraryW(dlls[i]);
      if (module) {
        GLOG(("XInputLoader: loaded %ls", dlls[i]));
        mXInputEnable = reinterpret_cast<XInputEnable_func>(
            GetProcAddress(module, "XInputEnable"));
        // Checking if `XInputGetStateEx` is available. If not,
        // we will fallback to use `XInputGetState`.
        mXInputGetState = reinterpret_cast<decltype(XInputGetState)*>(
            GetProcAddress(module, kXInputGetStateExOrdinal));
        if (mXInputGetState) {
          GLOG(("XInputLoader: using XInputGetStateEx (ordinal 100)"));
        } else {
          mXInputGetState = reinterpret_cast<decltype(XInputGetState)*>(
              GetProcAddress(module, "XInputGetState"));
          GLOG(
              ("XInputLoader: XInputGetStateEx unavailable, using "
               "XInputGetState"));
        }
        MOZ_ASSERT(mXInputGetState &&
                   "XInputGetState must be linked successfully.");

        // Used for haptics. If it fails to load, rumble is simply unavailable;
        // input still works, so this is not gated in operator bool.
        mXInputSetState = reinterpret_cast<decltype(XInputSetState)*>(
            GetProcAddress(module, "XInputSetState"));
        GLOG(("XInputLoader: XInputSetState %s",
              mXInputSetState ? "available" : "NOT available (no haptics)"));

        if (mXInputEnable) {
          mXInputEnable(TRUE);
        }
        break;
      }
    }
    if (!module) {
      GLOG(("XInputLoader: failed to load any XInput DLL"));
    }
  }

  ~XInputLoader() {
    mXInputEnable = nullptr;
    mXInputGetState = nullptr;
    mXInputSetState = nullptr;

    if (module) {
      FreeLibrary(module);
    }
  }

  explicit operator bool() { return module && mXInputGetState; }

  HMODULE module;
  decltype(XInputGetState)* mXInputGetState;
  decltype(XInputSetState)* mXInputSetState;
  XInputEnable_func mXInputEnable;
};

bool GetPreparsedData(HANDLE handle, nsTArray<uint8_t>& data) {
  UINT size;
  if (GetRawInputDeviceInfo(handle, RIDI_PREPARSEDDATA, nullptr, &size) ==
      kRawInputError) {
    return false;
  }
  data.SetLength(size);
  return GetRawInputDeviceInfo(handle, RIDI_PREPARSEDDATA, data.Elements(),
                               &size) > 0;
}

/*
 * Given an axis value and a minimum and maximum range,
 * scale it to be in the range -1.0 .. 1.0.
 */
double ScaleAxis(ULONG value, LONG min, LONG max) {
  return 2.0 * (value - min) / (max - min) - 1.0;
}

// Nintendo Switch Pro controller (also reported by 8BitDo pads in Switch mode).
// Its HID report descriptor doesn't describe the 0x30 full input report it
// streams over USB, so HidP_* extracts garbage; the report is parsed by hand
// instead (see WindowsGamepadService::ParseSwitchProReport).
const uint16_t kSwitchProVendorId = 0x057e;
const uint16_t kSwitchProProductId = 0x2009;
const uint8_t kSwitchProFullReportId = 0x30;
// Default analog-stick calibration; per-device SPI calibration is not read.
const int kSwitchStickCenter = 2050;
const int kSwitchStickMin = 550;
const int kSwitchStickMax = 3550;
const int kSwitchStickDeadzone = 160;

// Normalize a 12-bit Switch Pro stick axis to -1.0 .. 1.0 with default
// calibration.
double NormalizeSwitchAxis(uint16_t value) {
  const double scaled = 2.0 * (static_cast<double>(value) - kSwitchStickMin) /
                            (kSwitchStickMax - kSwitchStickMin) -
                        1.0;
  return std::clamp(scaled, -1.0, 1.0);
}

// Over Bluetooth a DualShock 4 switches from its basic input report 0x01 to the
// extended report 0x11 once some feature reports have been read (Windows' own
// DualShock 4 support does this).  Its descriptor describes 0x11 only as vendor
// data, but the report holds the basic report's fields two bytes further in,
// followed by the touchpad data at the USB report offsets plus two.
const uint8_t kDualshock4BasicReportId = 0x01;
const uint8_t kDualshock4BluetoothReportId = 0x11;
const size_t kDualshock4BluetoothOffset = 2;

// The 8BitDo Pro 2 in D-input mode keeps sending its enhanced report 0x04 once
// it has been enabled (as SDL does), instead of the report 0x03 its descriptor
// describes.  See WindowsGamepadService::ParseEightBitDoEnhancedReport.
const uint8_t kEightBitDoEnhancedReportId = 0x04;
const ULONG kEightBitDoEnhancedReportMinLength = 10;

bool IsDualshock4(const Gamepad& aGamepad) {
  const auto id =
      static_cast<GamepadId>((aGamepad.vendorId << 16) | aGamepad.productId);
  return id == GamepadId::kSonyProduct05c4 || id == GamepadId::kSonyProduct09cc;
}

// Rebuild report 0x11 as report 0x01 of the same length, so the descriptor
// parses it and Dualshock4Remapper::ProcessTouchData finds the touchpad data
// at the USB offsets.
void TranslateDualshock4BluetoothReport(const BYTE* aReport, ULONG aLength,
                                        nsTArray<char>& aBasicReport) {
  aBasicReport.SetLength(aLength);
  memset(aBasicReport.Elements(), 0, aLength);
  aBasicReport[0] = kDualshock4BasicReportId;
  memcpy(aBasicReport.Elements() + 1, aReport + 1 + kDualshock4BluetoothOffset,
         aLength - 1 - kDualshock4BluetoothOffset);
}

// HidD_GetProductString fails for Bluetooth LE HID devices.  Their name is
// the FriendlyName of the Bluetooth LE device node, two levels above the HID
// device: HID device -> HID over GATT service -> Bluetooth LE device.  The HID
// and GATT service nodes normally have no FriendlyName, so this returns the
// nearest one at most two levels up, truncated to fit aName.
bool GetAncestorFriendlyName(const wchar_t* aInterfacePath,
                             wchar_t (&aName)[128]) {
  wchar_t instanceId[MAX_DEVICE_ID_LEN];
  ULONG size = sizeof(instanceId);
  DEVPROPTYPE type;
  if (CM_Get_Device_Interface_PropertyW(
          aInterfacePath, &DEVPKEY_Device_InstanceId, &type,
          reinterpret_cast<PBYTE>(instanceId), &size, 0) != CR_SUCCESS) {
    return false;
  }
  DEVINST devInst;
  if (CM_Locate_DevNodeW(&devInst, instanceId, CM_LOCATE_DEVNODE_NORMAL) !=
      CR_SUCCESS) {
    return false;
  }
  for (int depth = 0; depth < 3; depth++) {
    size = 0;
    if (CM_Get_DevNode_PropertyW(devInst, &DEVPKEY_Device_FriendlyName, &type,
                                 nullptr, &size, 0) == CR_BUFFER_SMALL &&
        size > sizeof(wchar_t)) {
      nsTArray<wchar_t> friendlyName;
      friendlyName.SetLength(size / sizeof(wchar_t));
      if (CM_Get_DevNode_PropertyW(
              devInst, &DEVPKEY_Device_FriendlyName, &type,
              reinterpret_cast<PBYTE>(friendlyName.Elements()), &size,
              0) != CR_SUCCESS ||
          type != DEVPROP_TYPE_STRING) {
        return false;
      }
      wcsncpy_s(aName, std::size(aName), friendlyName.Elements(), _TRUNCATE);
      return true;
    }
    DEVINST parent;
    if (CM_Get_Parent(&parent, devInst, 0) != CR_SUCCESS) {
      return false;
    }
    devInst = parent;
  }
  return false;
}

/*
 * Return true if this USB HID usage page and usage are of a type we
 * know how to handle.
 */
bool SupportedUsage(USHORT page, USHORT usage) {
  for (unsigned i = 0; i < std::size(kUsagePages); i++) {
    if (page == kUsagePages[i].usagePage && usage == kUsagePages[i].usage) {
      return true;
    }
  }
  return false;
}

class HIDLoader {
 public:
  HIDLoader()
      : mHidD_GetProductString(nullptr),
        mHidP_GetCaps(nullptr),
        mHidP_GetButtonCaps(nullptr),
        mHidP_GetValueCaps(nullptr),
        mHidP_GetUsages(nullptr),
        mHidP_GetUsageValue(nullptr),
        mHidP_GetScaledUsageValue(nullptr),
        mModule(LoadLibraryW(L"hid.dll")) {
    if (mModule) {
      mHidD_GetProductString =
          reinterpret_cast<decltype(HidD_GetProductString)*>(
              GetProcAddress(mModule, "HidD_GetProductString"));
      mHidP_GetCaps = reinterpret_cast<decltype(HidP_GetCaps)*>(
          GetProcAddress(mModule, "HidP_GetCaps"));
      mHidP_GetButtonCaps = reinterpret_cast<decltype(HidP_GetButtonCaps)*>(
          GetProcAddress(mModule, "HidP_GetButtonCaps"));
      mHidP_GetValueCaps = reinterpret_cast<decltype(HidP_GetValueCaps)*>(
          GetProcAddress(mModule, "HidP_GetValueCaps"));
      mHidP_GetUsages = reinterpret_cast<decltype(HidP_GetUsages)*>(
          GetProcAddress(mModule, "HidP_GetUsages"));
      mHidP_GetUsageValue = reinterpret_cast<decltype(HidP_GetUsageValue)*>(
          GetProcAddress(mModule, "HidP_GetUsageValue"));
      mHidP_GetScaledUsageValue =
          reinterpret_cast<decltype(HidP_GetScaledUsageValue)*>(
              GetProcAddress(mModule, "HidP_GetScaledUsageValue"));
    }
  }

  ~HIDLoader() {
    if (mModule) {
      FreeLibrary(mModule);
    }
  }

  explicit operator bool() {
    return mModule && mHidD_GetProductString && mHidP_GetCaps &&
           mHidP_GetButtonCaps && mHidP_GetValueCaps && mHidP_GetUsages &&
           mHidP_GetUsageValue && mHidP_GetScaledUsageValue;
  }

  decltype(HidD_GetProductString)* mHidD_GetProductString;
  decltype(HidP_GetCaps)* mHidP_GetCaps;
  decltype(HidP_GetButtonCaps)* mHidP_GetButtonCaps;
  decltype(HidP_GetValueCaps)* mHidP_GetValueCaps;
  decltype(HidP_GetUsages)* mHidP_GetUsages;
  decltype(HidP_GetUsageValue)* mHidP_GetUsageValue;
  decltype(HidP_GetScaledUsageValue)* mHidP_GetScaledUsageValue;

 private:
  HMODULE mModule;
};

HWND sHWnd = nullptr;

static void DirectInputMessageLoopOnceCallback(nsITimer* aTimer,
                                               void* aClosure) {
  MOZ_ASSERT(NS_GetCurrentThread() == gMonitorThread);
  MSG msg;
  while (PeekMessageW(&msg, sHWnd, 0, 0, PM_REMOVE) > 0) {
    TranslateMessage(&msg);
    DispatchMessage(&msg);
  }
  aTimer->Cancel();
  if (!sIsShutdown) {
    aTimer->InitWithNamedFuncCallback(DirectInputMessageLoopOnceCallback,
                                      nullptr, kWindowsGamepadPollInterval,
                                      nsITimer::TYPE_ONE_SHOT,
                                      "DirectInputMessageLoopOnceCallback"_ns);
  }
}

class WindowsGamepadService {
 public:
  WindowsGamepadService() {
    mDirectInputTimer = NS_NewTimer();
    mXInputTimer = NS_NewTimer();
    mDeviceChangeTimer = NS_NewTimer();
  }
  virtual ~WindowsGamepadService() { Cleanup(); }

  void DevicesChanged(bool aIsStablizing);

  void StartMessageLoop() {
    MOZ_ASSERT(mDirectInputTimer);
    mDirectInputTimer->InitWithNamedFuncCallback(
        DirectInputMessageLoopOnceCallback, nullptr,
        kWindowsGamepadPollInterval, nsITimer::TYPE_ONE_SHOT,
        "DirectInputMessageLoopOnceCallback"_ns);
  }

  void Startup();
  void Shutdown();
  // Parse gamepad input from a WM_INPUT message.
  bool HandleRawInput(HRAWINPUT handle);
  // Parse a Nintendo Switch Pro 0x30 full input report directly, emitting
  // button/axis events. Used instead of the HID-usage path, which the device's
  // report descriptor doesn't support.
  void ParseSwitchProReport(Gamepad& aGamepad, const BYTE* aData);
  void ParseEightBitDoEnhancedReport(Gamepad& aGamepad, const BYTE* aData);
  void SetLightIndicatorColor(const Tainted<GamepadHandle>& aGamepadHandle,
                              const Tainted<uint32_t>& aLightColorIndex,
                              const uint8_t& aRed, const uint8_t& aGreen,
                              const uint8_t& aBlue);
  void PlayHapticEffect(GamepadHandle aGamepadHandle, uint32_t aHapticIndex,
                        const GamepadHapticEffect& aEffect, uint64_t aToken);
  void StopHapticEffect(GamepadHandle aGamepadHandle, uint64_t aToken);
  size_t WriteOutputReport(const nsTArray<uint8_t>& aReport);
  static void XInputMessageLoopOnceCallback(nsITimer* aTimer, void* aClosure);
  static void DevicesChangeCallback(nsITimer* aTimer, void* aService);

 private:
  void ScanForDevices();
  // Look for connected raw input devices.
  void ScanForRawInputDevices();
  // Look for connected XInput devices.
  bool ScanForXInputDevices();
  bool HaveXInputGamepad(unsigned int userIndex);

  bool mIsXInputMonitoring;
  void PollXInput();
  void CheckXInputChanges(Gamepad& gamepad, XINPUT_STATE& state);

#ifdef MOZ_GAMEPAD_HAS_WGI
  // Activate the Windows.Gaming.Input statics. Runs on gMonitorThread.
  void InitializeWGI();
  // WGI discovers gamepads asynchronously, so get_Gamepads() may be empty at
  // startup even with a controller connected.  Rescan whenever WGI reports a
  // gamepad added or removed.
  void RegisterWGIEvents();
  void UnregisterWGIEvents();
  // Enumerate currently-connected WGI gamepads, adding any new ones. Returns
  // true if at least one WGI gamepad is present (so polling should continue).
  bool ScanForWGIDevices();
  // Mark an already-known WGI gamepad present, matching by COM identity.
  bool HaveWGIGamepad(WGI::IGamepad* aGamepad);
  ComPtr<WGI::IRawGameController> GetWGIRawController(WGI::IGamepad* aGamepad);
  struct WGIGamepadInfo {
    // "vvvv-pppp-name", matching the raw input id format; "xinput" if the
    // hardware ids are unavailable.
    nsCString mId;
    // Bitmask of GamepadHapticEffectType values the controller supports:
    // dual-rumble always, plus trigger-rumble for Xbox One/Series controllers.
    uint32_t mSupportedEffects;
  };
  WGIGamepadInfo GetWGIGamepadInfo(WGI::IRawGameController* aRawController);
  // Windows also exposes some HID gamepads, such as DualShock 4 and Switch Pro
  // controllers, through WGI.  Raw input already handles those with their
  // remappers, so they are left out of WGI.  A WGI gamepad that raw input
  // picked up after it was added is then removed by ScanForDevices().
  bool IsRawInputGamepad(WGI::IRawGameController* aRawController);
  void PollWGI();
  void PollWGIGuideButton(GamepadPlatformService* aService);
  void CheckWGIChanges(GamepadPlatformService* aService, Gamepad& aGamepad,
                       const WGI::GamepadReading& aReading);
  // The Guide/Nexus button is absent from WGI readings; read it from XInput.
  // Refresh the cache of which XInput slots hold a connected controller.
  // Querying a disconnected slot with XInputGetState is expensive, so this is
  // done only on device changes rather than every poll.
  void RefreshXInputConnectedSlots();

  // Cached XInput slot connectivity for the Guide-button probe, and a poll
  // counter used to throttle that probe (see kGuidePollInterval).
  bool mXInputSlotConnected[XUSER_MAX_COUNT] = {};
  uint32_t mPollCount = 0;
#endif

  // Apply aGamepad's stored haptic magnitudes to its motors (or zero them when
  // aOn is false), routing to WGI or XInput depending on the gamepad's type.
  void ApplyHapticMotors(const Gamepad& aGamepad, bool aOn);

  // Get information about a raw input gamepad.
  bool GetRawGamepad(HANDLE handle);
  void Cleanup();

  // Haptics helpers, all run on gMonitorThread.
  Gamepad* GetHapticGamepad(GamepadHandle aGamepadHandle);

  // Whether Xbox-class controllers go through Windows.Gaming.Input rather than
  // XInput, which is the fallback when WGI isn't available at runtime.
  bool UsingWGI() const {
#ifdef MOZ_GAMEPAD_HAS_WGI
    return !!mGamepadStatics;
#else
    return false;
#endif
  }
  void ArmHapticTimer(Gamepad& aGamepad, uint32_t aDelayMs);
  void OnHapticTimer(GamepadHandle aGamepadHandle, uint64_t aToken);
  void StopMotors(const Gamepad& aGamepad);
  // Cancel the playing effect, zero the motors, and resolve its promise with
  // aResult.
  void CancelActiveHaptic(Gamepad& aGamepad, GamepadHapticsResult aResult);

  // List of connected devices.
  nsTArray<Gamepad> mGamepads;

  HIDLoader mHID;
  nsAutoHandle mHidHandle;
  XInputLoader mXInput;

#ifdef MOZ_GAMEPAD_HAS_WGI
  ComPtr<WGI::IGamepadStatics> mGamepadStatics;
  ComPtr<WGI::IRawGameControllerStatics> mRawGameControllerStatics;
  EventRegistrationToken mWGIGamepadAddedToken{};
  EventRegistrationToken mWGIGamepadRemovedToken{};
#endif

  nsCOMPtr<nsITimer> mDirectInputTimer;
  nsCOMPtr<nsITimer> mXInputTimer;
  nsCOMPtr<nsITimer> mDeviceChangeTimer;
};

void WindowsGamepadService::ScanForRawInputDevices() {
  if (!mHID) {
    return;
  }

  UINT numDevices;
  if (GetRawInputDeviceList(nullptr, &numDevices, sizeof(RAWINPUTDEVICELIST)) ==
      kRawInputError) {
    return;
  }
  nsTArray<RAWINPUTDEVICELIST> devices(numDevices);
  devices.SetLength(numDevices);
  if (GetRawInputDeviceList(devices.Elements(), &numDevices,
                            sizeof(RAWINPUTDEVICELIST)) == kRawInputError) {
    return;
  }

  for (unsigned i = 0; i < devices.Length(); i++) {
    if (devices[i].dwType == RIM_TYPEHID) {
      GetRawGamepad(devices[i].hDevice);
    }
  }
}

// static
void WindowsGamepadService::XInputMessageLoopOnceCallback(nsITimer* aTimer,
                                                          void* aService) {
  MOZ_ASSERT(aService);
  WindowsGamepadService* self = static_cast<WindowsGamepadService*>(aService);
  if (self->UsingWGI()) {
#ifdef MOZ_GAMEPAD_HAS_WGI
    self->PollWGI();
#endif
  } else {
    self->PollXInput();
  }
  if (self->mIsXInputMonitoring) {
    aTimer->Cancel();
    aTimer->InitWithNamedFuncCallback(
        XInputMessageLoopOnceCallback, self, kWindowsGamepadPollInterval,
        nsITimer::TYPE_ONE_SHOT, "XInputMessageLoopOnceCallback"_ns);
  }
}

// static
void WindowsGamepadService::DevicesChangeCallback(nsITimer* aTimer,
                                                  void* aService) {
  MOZ_ASSERT(aService);
  WindowsGamepadService* self = static_cast<WindowsGamepadService*>(aService);
  self->DevicesChanged(false);
}

bool WindowsGamepadService::HaveXInputGamepad(unsigned int userIndex) {
  for (unsigned int i = 0; i < mGamepads.Length(); i++) {
    if (mGamepads[i].type == kXInputGamepad &&
        mGamepads[i].userIndex == userIndex) {
      mGamepads[i].present = true;
      return true;
    }
  }
  return false;
}

bool WindowsGamepadService::ScanForXInputDevices() {
  MOZ_ASSERT(mXInput, "XInput should be present!");

  bool found = false;
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
    return found;
  }

  for (unsigned int i = 0; i < XUSER_MAX_COUNT; i++) {
    XINPUT_STATE state = {};

    if (!mXInput.mXInputGetState) {
      GLOG(("ScanForXInputDevices: slot %u: no XInputGetState", i));
      continue;
    }
    DWORD result = mXInput.mXInputGetState(i, &state);
    GLOG(("ScanForXInputDevices: slot %u: XInputGetState result=0x%lx%s", i,
          result, result == ERROR_SUCCESS ? " (connected)" : ""));
    if (result != ERROR_SUCCESS) {
      continue;
    }

    found = true;
    // See if this device is already present in our list.
    if (HaveXInputGamepad(i)) {
      GLOG(("ScanForXInputDevices: slot %u: already tracked", i));
      continue;
    }

    // Not already present, add it.
    Gamepad gamepad(kStandardGamepadAxes, kStandardGamepadButtons,
                    kXInputGamepad);
    gamepad.userIndex = i;
    gamepad.state = state;
    gamepad.gamepadHandle = service->AddGamepad(
        "xinput", GamepadMappingType::Standard, kStandardGamepadButtons,
        kStandardGamepadAxes, 0,
        mXInput.mXInputSetState
            ? GamepadHapticEffectTypeBit(GamepadHapticEffectType::Dual_rumble)
            : 0,
        0, 0);
    GLOG(("ScanForXInputDevices: slot %u: added XInput gamepad handle=%08x", i,
          gamepad.gamepadHandle.Hash()));
    mGamepads.AppendElement(std::move(gamepad));
  }

  return found;
}

#ifdef MOZ_GAMEPAD_HAS_WGI
void WindowsGamepadService::InitializeWGI() {
  if (mGamepadStatics) {
    return;
  }
  // mscom::ProcessRuntime puts gMonitorThread in the implicit MTA.
  MOZ_ASSERT(mozilla::mscom::IsCurrentThreadMTA());
  HRESULT hr = GetActivationFactory(
      HStringReference(RuntimeClass_Windows_Gaming_Input_Gamepad).Get(),
      &mGamepadStatics);
  GLOG(("InitializeWGI: IGamepadStatics %s (hr=0x%lx)",
        SUCCEEDED(hr) && mGamepadStatics ? "OK" : "FAILED", (unsigned long)hr));
  hr = GetActivationFactory(
      HStringReference(RuntimeClass_Windows_Gaming_Input_RawGameController)
          .Get(),
      &mRawGameControllerStatics);
  GLOG(("InitializeWGI: IRawGameControllerStatics %s (hr=0x%lx)",
        SUCCEEDED(hr) && mRawGameControllerStatics ? "OK" : "FAILED",
        (unsigned long)hr));
}

void WindowsGamepadService::RegisterWGIEvents() {
  if (!mGamepadStatics) {
    return;
  }
  // The handlers run on a WinRT thread pool thread, and can still run after
  // they're unregistered, once the monitor thread is gone.
  auto handler = Callback<IEventHandler<WGI::Gamepad*>>(
      [thread = nsCOMPtr<nsISerialEventTarget>(GetCurrentSerialEventTarget())](
          IInspectable*, WGI::IGamepad*) -> HRESULT {
        (void)thread->Dispatch(
            NS_NewRunnableFunction("WindowsGamepadService::WGIGamepadsChanged",
                                   [] {
                                     if (gService) {
                                       gService->DevicesChanged(true);
                                     }
                                   }),
            NS_DISPATCH_FALLIBLE);
        return S_OK;
      });
  HRESULT hr =
      mGamepadStatics->add_GamepadAdded(handler.Get(), &mWGIGamepadAddedToken);
  GLOG(("RegisterWGIEvents: GamepadAdded hr=0x%lx", (unsigned long)hr));
  hr = mGamepadStatics->add_GamepadRemoved(handler.Get(),
                                           &mWGIGamepadRemovedToken);
  GLOG(("RegisterWGIEvents: GamepadRemoved hr=0x%lx", (unsigned long)hr));
}

void WindowsGamepadService::UnregisterWGIEvents() {
  if (mWGIGamepadAddedToken.value) {
    mGamepadStatics->remove_GamepadAdded(mWGIGamepadAddedToken);
    mWGIGamepadAddedToken = {};
  }
  if (mWGIGamepadRemovedToken.value) {
    mGamepadStatics->remove_GamepadRemoved(mWGIGamepadRemovedToken);
    mWGIGamepadRemovedToken = {};
  }
}

ComPtr<WGI::IRawGameController> WindowsGamepadService::GetWGIRawController(
    WGI::IGamepad* aGamepad) {
  ComPtr<WGI::IRawGameController> rawController;
  ComPtr<WGI::IGameController> gameController;
  if (mRawGameControllerStatics &&
      SUCCEEDED(aGamepad->QueryInterface(IID_PPV_ARGS(&gameController)))) {
    mRawGameControllerStatics->FromGameController(gameController.Get(),
                                                  &rawController);
  }
  return rawController;
}

WindowsGamepadService::WGIGamepadInfo WindowsGamepadService::GetWGIGamepadInfo(
    WGI::IRawGameController* aRawController) {
  WGIGamepadInfo info{"xinput"_ns, GamepadHapticEffectTypeBit(
                                       GamepadHapticEffectType::Dual_rumble)};
  UINT16 vendorId = 0;
  UINT16 productId = 0;
  if (!aRawController ||
      FAILED(aRawController->get_HardwareVendorId(&vendorId)) ||
      FAILED(aRawController->get_HardwareProductId(&productId))) {
    GLOG(("GetWGIGamepadInfo: failed to read VID/PID"));
    return info;
  }

  const bool hasTrigger = GamepadHasTriggerRumble(vendorId, productId);
  GLOG(("GetWGIGamepadInfo: vid=0x%04x pid=0x%04x trigger-rumble=%s",
        (unsigned)vendorId, (unsigned)productId, hasTrigger ? "yes" : "no"));
  if (hasTrigger) {
    info.mSupportedEffects |=
        GamepadHapticEffectTypeBit(GamepadHapticEffectType::Trigger_rumble);
  }

  nsAutoCString name;
  ComPtr<WGI::IRawGameController2> rawController2;
  HString displayName;
  if (SUCCEEDED(
          aRawController->QueryInterface(IID_PPV_ARGS(&rawController2))) &&
      SUCCEEDED(rawController2->get_DisplayName(displayName.GetAddressOf()))) {
    UINT32 length = 0;
    const wchar_t* buffer = displayName.GetRawBuffer(&length);
    CopyUTF16toUTF8(Span(reinterpret_cast<const char16_t*>(buffer), length),
                    name);
  }
  if (name.IsEmpty()) {
    name.AssignLiteral("Unknown Gamepad");
  }
  info.mId = nsPrintfCString("%04x-%04x-%s", vendorId, productId, name.get());
  return info;
}

bool WindowsGamepadService::IsRawInputGamepad(
    WGI::IRawGameController* aRawController) {
  UINT16 vendorId = 0;
  UINT16 productId = 0;
  if (!aRawController ||
      FAILED(aRawController->get_HardwareVendorId(&vendorId)) ||
      FAILED(aRawController->get_HardwareProductId(&productId))) {
    return false;
  }
  for (const Gamepad& gamepad : mGamepads) {
    if (gamepad.type == kRawInputGamepad && gamepad.present &&
        gamepad.vendorId == vendorId && gamepad.productId == productId) {
      return true;
    }
  }
  return false;
}

bool WindowsGamepadService::HaveWGIGamepad(WGI::IGamepad* aGamepad) {
  ComPtr<WGI::IGamepad> incoming = aGamepad;
  ComPtr<IUnknown> incomingId;
  incoming.As(&incomingId);
  for (Gamepad& gamepad : mGamepads) {
    if (gamepad.type != kWGIGamepad || !gamepad.wgiGamepad) {
      continue;
    }
    ComPtr<IUnknown> knownId;
    gamepad.wgiGamepad.As(&knownId);
    if (knownId.Get() == incomingId.Get()) {
      gamepad.present = true;
      return true;
    }
  }
  return false;
}

bool WindowsGamepadService::ScanForWGIDevices() {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service || !mGamepadStatics) {
    GLOG(("ScanForWGIDevices: skipped (service=%s statics=%s)",
          service ? "ok" : "null", mGamepadStatics ? "ok" : "null"));
    return false;
  }

  ComPtr<IVectorView<WGI::Gamepad*>> gamepads;
  HRESULT hr = mGamepadStatics->get_Gamepads(&gamepads);
  if (FAILED(hr) || !gamepads) {
    GLOG(("ScanForWGIDevices: get_Gamepads failed (hr=0x%lx)",
          (unsigned long)hr));
    // No information; keep the WGI gamepads we already have rather than letting
    // ScanForDevices() remove them, unless raw input now handles them.
    bool found = false;
    for (Gamepad& gamepad : mGamepads) {
      if (gamepad.type == kWGIGamepad &&
          !IsRawInputGamepad(
              GetWGIRawController(gamepad.wgiGamepad.Get()).Get())) {
        gamepad.present = true;
        found = true;
      }
    }
    return found;
  }

  unsigned int count = 0;
  gamepads->get_Size(&count);
  GLOG(("ScanForWGIDevices: WGI reports %u gamepad(s)", count));
  bool found = false;
  for (unsigned int i = 0; i < count; i++) {
    ComPtr<WGI::IGamepad> wgiGamepad;
    if (FAILED(gamepads->GetAt(i, &wgiGamepad)) || !wgiGamepad) {
      GLOG(("ScanForWGIDevices: GetAt(%u) failed", i));
      continue;
    }
    if (IsRawInputGamepad(GetWGIRawController(wgiGamepad.Get()).Get())) {
      GLOG(("ScanForWGIDevices: gamepad[%u] handled by raw input", i));
      continue;
    }
    found = true;
    if (HaveWGIGamepad(wgiGamepad.Get())) {
      GLOG(("ScanForWGIDevices: gamepad[%u] already tracked", i));
      continue;
    }

    // WGI exposes the Standard Gamepad layout directly, with a single haptic
    // actuator that supports dual-rumble (and trigger-rumble on Xbox
    // One/Series controllers).
    const WGIGamepadInfo info =
        GetWGIGamepadInfo(GetWGIRawController(wgiGamepad.Get()).Get());
    Gamepad gamepad(kStandardGamepadAxes, kStandardGamepadButtons, kWGIGamepad);
    gamepad.wgiGamepad = std::move(wgiGamepad);
    gamepad.gamepadHandle = service->AddGamepad(
        info.mId.get(), GamepadMappingType::Standard, kStandardGamepadButtons,
        kStandardGamepadAxes, 0, info.mSupportedEffects, 0, 0);
    GLOG(
        ("ScanForWGIDevices: added WGI gamepad[%u] handle=%08x id=%s "
         "supportedEffects=0x%x",
         i, gamepad.gamepadHandle.Hash(), info.mId.get(),
         info.mSupportedEffects));
    mGamepads.AppendElement(std::move(gamepad));
  }
  return found;
}

void WindowsGamepadService::RefreshXInputConnectedSlots() {
  for (DWORD i = 0; i < XUSER_MAX_COUNT; i++) {
    XINPUT_STATE state = {};
    mXInputSlotConnected[i] =
        mXInput.mXInputGetState &&
        mXInput.mXInputGetState(i, &state) == ERROR_SUCCESS;
  }
}

void WindowsGamepadService::PollWGI() {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
    return;
  }

  for (Gamepad& gamepad : mGamepads) {
    if (gamepad.type != kWGIGamepad || !gamepad.wgiGamepad) {
      continue;
    }

    WGI::GamepadReading reading;
    if (SUCCEEDED(gamepad.wgiGamepad->GetCurrentReading(&reading)) &&
        reading.Timestamp != gamepad.wgiLastReading.Timestamp) {
      CheckWGIChanges(service, gamepad, reading);
    }
  }

  // XInput is costly, so only probe the Guide button every
  // kGuidePollInterval-th tick.
  if (++mPollCount % kGuidePollInterval == 0) {
    PollWGIGuideButton(service);
  }
}

// The Guide button is not part of a WGI reading.  Following Chromium, read it
// from XInput and assign it to the first WGI gamepad only.
void WindowsGamepadService::PollWGIGuideButton(
    GamepadPlatformService* aService) {
  Gamepad* first = nullptr;
  for (Gamepad& gamepad : mGamepads) {
    if (gamepad.type == kWGIGamepad) {
      first = &gamepad;
      break;
    }
  }
  if (!first || !mXInput.mXInputGetState) {
    return;
  }

  // Only probe slots known to be connected: XInputGetState on an empty slot is
  // expensive (see RefreshXInputConnectedSlots).
  bool meta = false;
  for (DWORD i = 0; i < XUSER_MAX_COUNT && !meta; i++) {
    XINPUT_STATE state = {};
    meta = mXInputSlotConnected[i] &&
           mXInput.mXInputGetState(i, &state) == ERROR_SUCCESS &&
           (state.Gamepad.wButtons & XINPUT_GAMEPAD_Guide);
  }
  if (meta != first->wgiLastGuide) {
    aService->NewButtonEvent(first->gamepadHandle, BUTTON_INDEX_META, meta);
    first->wgiLastGuide = meta;
  }
}

void WindowsGamepadService::CheckWGIChanges(
    GamepadPlatformService* aService, Gamepad& aGamepad,
    const WGI::GamepadReading& aReading) {
  const WGI::GamepadReading& last = aGamepad.wgiLastReading;

  // Digital buttons.
  for (const auto& map : kWGIButtonMap) {
    const bool pressed =
        (aReading.Buttons & map.mask) != WGI::GamepadButtons_None;
    const bool wasPressed =
        (last.Buttons & map.mask) != WGI::GamepadButtons_None;
    if (pressed != wasPressed) {
      aService->NewButtonEvent(aGamepad.gamepadHandle, map.mapped, pressed);
    }
  }

  // Triggers, reported as analog buttons 6 and 7. Match the XInput path's
  // pressed threshold.
  const double kTriggerThreshold = XINPUT_GAMEPAD_TRIGGER_THRESHOLD / 255.0;
  if (aReading.LeftTrigger != last.LeftTrigger) {
    aService->NewButtonEvent(aGamepad.gamepadHandle, kButtonLeftTrigger,
                             aReading.LeftTrigger >= kTriggerThreshold,
                             aReading.LeftTrigger);
  }
  if (aReading.RightTrigger != last.RightTrigger) {
    aService->NewButtonEvent(aGamepad.gamepadHandle, kButtonRightTrigger,
                             aReading.RightTrigger >= kTriggerThreshold,
                             aReading.RightTrigger);
  }

  // Thumbsticks. WGI uses +up/+right but the Standard Gamepad uses
  // +down/+right, so the Y axes are inverted.
  if (aReading.LeftThumbstickX != last.LeftThumbstickX) {
    aService->NewAxisMoveEvent(aGamepad.gamepadHandle, kLeftStickXAxis,
                               aReading.LeftThumbstickX);
  }
  if (aReading.LeftThumbstickY != last.LeftThumbstickY) {
    aService->NewAxisMoveEvent(aGamepad.gamepadHandle, kLeftStickYAxis,
                               -aReading.LeftThumbstickY);
  }
  if (aReading.RightThumbstickX != last.RightThumbstickX) {
    aService->NewAxisMoveEvent(aGamepad.gamepadHandle, kRightStickXAxis,
                               aReading.RightThumbstickX);
  }
  if (aReading.RightThumbstickY != last.RightThumbstickY) {
    aService->NewAxisMoveEvent(aGamepad.gamepadHandle, kRightStickYAxis,
                               -aReading.RightThumbstickY);
  }

  aGamepad.wgiLastReading = aReading;
}
#endif  // MOZ_GAMEPAD_HAS_WGI

void WindowsGamepadService::ScanForDevices() {
  GLOG(("ScanForDevices: start (currently tracking %u gamepad(s))",
        (unsigned)mGamepads.Length()));
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
    return;
  }

  for (int i = mGamepads.Length() - 1; i >= 0; i--) {
    mGamepads[i].present = false;
  }

  if (mHID) {
    ScanForRawInputDevices();
  } else {
    GLOG(("ScanForDevices: HID not available, skipping raw-input scan"));
  }
  if (UsingWGI()) {
#ifdef MOZ_GAMEPAD_HAS_WGI
    // Xbox-class controllers are handled through Windows.Gaming.Input. Refresh
    // the XInput slot cache used by the (throttled) Guide-button probe here,
    // rather than on every poll.
    RefreshXInputConnectedSlots();
    mXInputTimer->Cancel();
    if (ScanForWGIDevices()) {
      GLOG(("ScanForDevices: WGI gamepad(s) found, polling started"));
      mIsXInputMonitoring = true;
      mXInputTimer->InitWithNamedFuncCallback(
          XInputMessageLoopOnceCallback, this, kWindowsGamepadPollInterval,
          nsITimer::TYPE_ONE_SHOT, "GamepadPollTimer"_ns);
    } else {
      GLOG(("ScanForDevices: no WGI gamepads found"));
      mIsXInputMonitoring = false;
    }
#endif
  } else if (mXInput) {
    mXInputTimer->Cancel();
    if (ScanForXInputDevices()) {
      GLOG(("ScanForDevices: XInput gamepad(s) found, polling started"));
      mIsXInputMonitoring = true;
      mXInputTimer->InitWithNamedFuncCallback(
          XInputMessageLoopOnceCallback, this, kWindowsGamepadPollInterval,
          nsITimer::TYPE_ONE_SHOT, "XInputMessageLoopOnceCallback"_ns);
    } else {
      GLOG(("ScanForDevices: no XInput gamepads found"));
      mIsXInputMonitoring = false;
    }
  } else {
    GLOG(("ScanForDevices: XInput not available"));
  }

  // Look for devices that are no longer present and remove them.
  for (int i = mGamepads.Length() - 1; i >= 0; i--) {
    if (!mGamepads[i].present) {
      GLOG(("ScanForDevices: removing disconnected gamepad handle=%08x",
            mGamepads[i].gamepadHandle.Hash()));
      CancelActiveHaptic(mGamepads[i], GamepadHapticsResult::Preempted);
      service->RemoveGamepad(mGamepads[i].gamepadHandle);
      mGamepads.RemoveElementAt(i);
    }
  }
  GLOG(("ScanForDevices: done, now tracking %u gamepad(s)",
        (unsigned)mGamepads.Length()));
}

void WindowsGamepadService::PollXInput() {
  for (unsigned int i = 0; i < mGamepads.Length(); i++) {
    if (mGamepads[i].type != kXInputGamepad) {
      continue;
    }

    XINPUT_STATE state = {};

    if (!mXInput.mXInputGetState ||
        mXInput.mXInputGetState(mGamepads[i].userIndex, &state) !=
            ERROR_SUCCESS) {
      continue;
    }

    if (state.dwPacketNumber != mGamepads[i].state.dwPacketNumber) {
      CheckXInputChanges(mGamepads[i], state);
    }
  }
}

void WindowsGamepadService::CheckXInputChanges(Gamepad& gamepad,
                                               XINPUT_STATE& state) {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
    return;
  }
  // Handle digital buttons first
  for (size_t b = 0; b < kNumMappings; b++) {
    if (state.Gamepad.wButtons & kXIButtonMap[b].button &&
        !(gamepad.state.Gamepad.wButtons & kXIButtonMap[b].button)) {
      // Button pressed
      service->NewButtonEvent(gamepad.gamepadHandle, kXIButtonMap[b].mapped,
                              true);
    } else if (!(state.Gamepad.wButtons & kXIButtonMap[b].button) &&
               gamepad.state.Gamepad.wButtons & kXIButtonMap[b].button) {
      // Button released
      service->NewButtonEvent(gamepad.gamepadHandle, kXIButtonMap[b].mapped,
                              false);
    }
  }

  // Then triggers
  if (state.Gamepad.bLeftTrigger != gamepad.state.Gamepad.bLeftTrigger) {
    const bool pressed =
        state.Gamepad.bLeftTrigger >= XINPUT_GAMEPAD_TRIGGER_THRESHOLD;
    service->NewButtonEvent(gamepad.gamepadHandle, kButtonLeftTrigger, pressed,
                            state.Gamepad.bLeftTrigger / 255.0);
  }
  if (state.Gamepad.bRightTrigger != gamepad.state.Gamepad.bRightTrigger) {
    const bool pressed =
        state.Gamepad.bRightTrigger >= XINPUT_GAMEPAD_TRIGGER_THRESHOLD;
    service->NewButtonEvent(gamepad.gamepadHandle, kButtonRightTrigger, pressed,
                            state.Gamepad.bRightTrigger / 255.0);
  }

  // Finally deal with analog sticks
  // TODO: bug 1001955 - Support deadzones.
  if (state.Gamepad.sThumbLX != gamepad.state.Gamepad.sThumbLX) {
    const float div = state.Gamepad.sThumbLX > 0 ? 32767.0 : 32768.0;
    service->NewAxisMoveEvent(gamepad.gamepadHandle, kLeftStickXAxis,
                              state.Gamepad.sThumbLX / div);
  }
  if (state.Gamepad.sThumbLY != gamepad.state.Gamepad.sThumbLY) {
    const float div = state.Gamepad.sThumbLY > 0 ? 32767.0 : 32768.0;
    service->NewAxisMoveEvent(gamepad.gamepadHandle, kLeftStickYAxis,
                              -1.0 * state.Gamepad.sThumbLY / div);
  }
  if (state.Gamepad.sThumbRX != gamepad.state.Gamepad.sThumbRX) {
    const float div = state.Gamepad.sThumbRX > 0 ? 32767.0 : 32768.0;
    service->NewAxisMoveEvent(gamepad.gamepadHandle, kRightStickXAxis,
                              state.Gamepad.sThumbRX / div);
  }
  if (state.Gamepad.sThumbRY != gamepad.state.Gamepad.sThumbRY) {
    const float div = state.Gamepad.sThumbRY > 0 ? 32767.0 : 32768.0;
    service->NewAxisMoveEvent(gamepad.gamepadHandle, kRightStickYAxis,
                              -1.0 * state.Gamepad.sThumbRY / div);
  }
  gamepad.state = state;
}

// Used to sort a list of axes by HID usage.
class HidValueComparator {
 public:
  bool Equals(const Gamepad::axisValue& c1,
              const Gamepad::axisValue& c2) const {
    return c1.caps.UsagePage == c2.caps.UsagePage &&
           c1.caps.Range.UsageMin == c2.caps.Range.UsageMin;
  }
  bool LessThan(const Gamepad::axisValue& c1,
                const Gamepad::axisValue& c2) const {
    if (c1.caps.UsagePage == c2.caps.UsagePage) {
      return c1.caps.Range.UsageMin < c2.caps.Range.UsageMin;
    }
    return c1.caps.UsagePage < c2.caps.UsagePage;
  }
};

// GetRawGamepad() processes its raw data from HID and
// then trying to remapping buttons and axes based on
// the mapping rules that are defined for different gamepad products.
bool WindowsGamepadService::GetRawGamepad(HANDLE handle) {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
    return true;
  }

  if (!mHID) {
    return false;
  }

  for (unsigned i = 0; i < mGamepads.Length(); i++) {
    if (mGamepads[i].type == kRawInputGamepad &&
        mGamepads[i].handle == handle) {
      mGamepads[i].present = true;
      return true;
    }
  }

  RID_DEVICE_INFO rdi = {};
  UINT size = rdi.cbSize = sizeof(RID_DEVICE_INFO);
  if (GetRawInputDeviceInfo(handle, RIDI_DEVICEINFO, &rdi, &size) ==
      kRawInputError) {
    GLOG(("GetRawGamepad: handle=%p: RIDI_DEVICEINFO failed", handle));
    return false;
  }
  // Ensure that this is a device we care about
  if (!SupportedUsage(rdi.hid.usUsagePage, rdi.hid.usUsage)) {
    GLOG(
        ("GetRawGamepad: handle=%p: unsupported usagePage=0x%x usage=0x%x "
         "(vid=0x%04lx pid=0x%04lx)",
         handle, (unsigned)rdi.hid.usUsagePage, (unsigned)rdi.hid.usUsage,
         rdi.hid.dwVendorId, rdi.hid.dwProductId));
    return false;
  }

  // Device name is a mostly-opaque string.
  if (GetRawInputDeviceInfo(handle, RIDI_DEVICENAME, nullptr, &size) ==
      kRawInputError) {
    return false;
  }

  nsTArray<wchar_t> devname(size);
  devname.SetLength(size);
  if (GetRawInputDeviceInfo(handle, RIDI_DEVICENAME, devname.Elements(),
                            &size) == kRawInputError) {
    return false;
  }

  // Per http://msdn.microsoft.com/en-us/library/windows/desktop/ee417014.aspx
  // device names containing "IG_" are XInput controllers. Ignore those
  // devices since we'll handle them with XInput.
  if (wcsstr(devname.Elements(), L"IG_")) {
    GLOG(
        ("GetRawGamepad: handle=%p: vid=0x%04lx pid=0x%04lx skipped "
         "(XInput/IG_ device)",
         handle, rdi.hid.dwVendorId, rdi.hid.dwProductId));
    return false;
  }

  // Product string is a human-readable name.
  // Per
  // http://msdn.microsoft.com/en-us/library/windows/hardware/ff539681%28v=vs.85%29.aspx
  // "For USB devices, the maximum string length is 126 wide characters (not
  // including the terminating NULL character)."
  wchar_t name[128] = {0};
  size = sizeof(name);
  nsTArray<char> gamepad_name;
  // Creating this file with FILE_FLAG_OVERLAPPED to perform
  // an asynchronous request in WriteOutputReport.
  mHidHandle.own(CreateFile(devname.Elements(), GENERIC_READ | GENERIC_WRITE,
                            FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr,
                            OPEN_EXISTING, FILE_FLAG_OVERLAPPED, nullptr));
  const bool haveName =
      (mHidHandle != INVALID_HANDLE_VALUE &&
       mHID.mHidD_GetProductString(mHidHandle, &name, size) && name[0]) ||
      GetAncestorFriendlyName(devname.Elements(), name);
  if (haveName) {
    int bytes =
        WideCharToMultiByte(CP_UTF8, 0, name, -1, nullptr, 0, nullptr, nullptr);
    gamepad_name.SetLength(bytes);
    WideCharToMultiByte(CP_UTF8, 0, name, -1, gamepad_name.Elements(), bytes,
                        nullptr, nullptr);
  }
  if (gamepad_name.Length() == 0 || !gamepad_name[0]) {
    const char kUnknown[] = "Unknown Gamepad";
    gamepad_name.SetLength(std::size(kUnknown));
    strcpy_s(gamepad_name.Elements(), gamepad_name.Length(), kUnknown);
  }

  char gamepad_id[256] = {0};
  _snprintf_s(gamepad_id, _TRUNCATE, "%04x-%04x-%s", rdi.hid.dwVendorId,
              rdi.hid.dwProductId, gamepad_name.Elements());

  GLOG(
      ("GetRawGamepad: handle=%p adding raw-input device '%s' "
       "usagePage=0x%x usage=0x%x",
       handle, gamepad_id, (unsigned)rdi.hid.usUsagePage,
       (unsigned)rdi.hid.usUsage));

  nsTArray<uint8_t> preparsedbytes;
  if (!GetPreparsedData(handle, preparsedbytes)) {
    GLOG(("GetRawGamepad: GetPreparsedData failed for '%s'", gamepad_id));
    return false;
  }

  PHIDP_PREPARSED_DATA parsed =
      reinterpret_cast<PHIDP_PREPARSED_DATA>(preparsedbytes.Elements());
  HIDP_CAPS caps;
  if (mHID.mHidP_GetCaps(parsed, &caps) != HIDP_STATUS_SUCCESS) {
    GLOG(("GetRawGamepad: HidP_GetCaps failed for '%s'", gamepad_id));
    return false;
  }

  // Enumerate buttons.
  USHORT count = caps.NumberInputButtonCaps;
  nsTArray<HIDP_BUTTON_CAPS> buttonCaps(count);
  buttonCaps.SetLength(count);
  if (mHID.mHidP_GetButtonCaps(HidP_Input, buttonCaps.Elements(), &count,
                               parsed) != HIDP_STATUS_SUCCESS) {
    GLOG(("GetRawGamepad: HidP_GetButtonCaps failed for '%s'", gamepad_id));
    return false;
  }
  // Buttons are indexed by usage, and some devices skip usages, so size the
  // array by the highest Button page usage rather than by the number of
  // buttons.
  uint32_t numButtons = 0;
  for (unsigned i = 0; i < count; i++) {
    if (buttonCaps[i].UsagePage != kButtonUsagePage) {
      continue;
    }
    const USAGE maxUsage = buttonCaps[i].IsRange ? buttonCaps[i].Range.UsageMax
                                                 : buttonCaps[i].NotRange.Usage;
    numButtons = std::max<uint32_t>(numButtons, maxUsage);
  }

  // Enumerate value caps, which represent axes and d-pads.
  count = caps.NumberInputValueCaps;
  nsTArray<HIDP_VALUE_CAPS> axisCaps(count);
  axisCaps.SetLength(count);
  if (mHID.mHidP_GetValueCaps(HidP_Input, axisCaps.Elements(), &count,
                              parsed) != HIDP_STATUS_SUCCESS) {
    GLOG(("GetRawGamepad: HidP_GetValueCaps failed for '%s'", gamepad_id));
    return false;
  }

  size_t numAxes = 0;
  nsTArray<Gamepad::axisValue> axes(kSimAxesLengthCap);
  // We store these value caps and handle the dpad info in GamepadRemapper
  // later.
  axes.SetLength(kSimAxesLengthCap);

  // Looking for the exisiting ramapping rule.
  bool defaultRemapper = false;
  RefPtr<GamepadRemapper> remapper =
      GetGamepadRemapper(rdi.hid.dwVendorId, rdi.hid.dwProductId,
                         gamepad_name.Elements(), defaultRemapper);
  MOZ_ASSERT(remapper);

  for (size_t i = 0; i < count; i++) {
    const USAGE usage = axisCaps[i].Range.UsageMin;
    const size_t axisIndex = usage - kAxisMinimumUsageNumber;
    const bool isSimAxis = !defaultRemapper &&
                           axisCaps[i].UsagePage == kSimUsagePage &&
                           (usage == kAcceleratorUsage || usage == kBrakeUsage);
    const bool isDesktopAxis = axisCaps[i].UsagePage == kDesktopUsagePage &&
                               axisIndex < kAxesLengthCap;
    if ((isDesktopAxis || isSimAxis) && !axes[axisIndex].active) {
      axes[axisIndex].caps = axisCaps[i];
      axes[axisIndex].active = true;
      numAxes = std::max(numAxes, axisIndex + 1);
    }
  }
  GLOG(("GetRawGamepad: '%s' remapper=%s buttons=%u axes=%zu mappingType=%d",
        gamepad_id, defaultRemapper ? "default" : "custom", numButtons, numAxes,
        static_cast<int>(remapper->GetMappingType())));

  // Not already present, add it.

  remapper->SetAxisCount(numAxes);
  remapper->SetButtonCount(numButtons);
  Gamepad gamepad(numAxes, numButtons, kRawInputGamepad);
  gamepad.handle = handle;
  gamepad.vendorId = static_cast<uint16_t>(rdi.hid.dwVendorId);
  gamepad.productId = static_cast<uint16_t>(rdi.hid.dwProductId);
  gamepad.isSwitchPro = (gamepad.vendorId == kSwitchProVendorId &&
                         gamepad.productId == kSwitchProProductId) ||
                        IsSwitchProClone(gamepad.vendorId, gamepad.productId,
                                         gamepad_name.Elements());

  for (unsigned i = 0; i < gamepad.numAxes; i++) {
    gamepad.axes[i] = axes[i];
  }

  gamepad.remapper = remapper.forget();
  nsTArray<GamepadButtonTypeOverride> buttonTypeOverrides;
  gamepad.remapper->GetButtonTypeOverrides(buttonTypeOverrides);
  // TODO: Bug 680289, implement gamepad haptics for Windows.
  gamepad.gamepadHandle = service->AddGamepad(
      gamepad_id, gamepad.remapper->GetMappingType(),
      gamepad.remapper->GetButtonCount(), gamepad.remapper->GetAxisCount(), 0,
      0, gamepad.remapper->GetLightIndicatorCount(),
      gamepad.remapper->GetTouchEventCount(), buttonTypeOverrides);
  GLOG(("GetRawGamepad: '%s' added handle=%08x", gamepad_id,
        gamepad.gamepadHandle.Hash()));

  nsTArray<GamepadLightIndicatorType> lightTypes;
  gamepad.remapper->GetLightIndicators(lightTypes);
  for (uint32_t i = 0; i < lightTypes.Length(); ++i) {
    if (lightTypes[i] != GamepadLightIndicator::DefaultType()) {
      service->NewLightIndicatorTypeEvent(gamepad.gamepadHandle, i,
                                          lightTypes[i]);
    }
  }

  mGamepads.AppendElement(std::move(gamepad));
  return true;
}

void WindowsGamepadService::ParseSwitchProReport(Gamepad& aGamepad,
                                                 const BYTE* aData) {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
    return;
  }

  // 0x30 full report layout: [3]=right-side buttons, [4]=shared buttons,
  // [5]=left-side buttons, [6..8]=left stick, [9..11]=right stick.
  const uint8_t rb = aData[3];
  const uint8_t sb = aData[4];
  const uint8_t lb = aData[5];

  auto setButton = [&](uint32_t aIndex, bool aPressed) {
    if (aIndex < aGamepad.buttons.Length() &&
        aGamepad.buttons[aIndex] != aPressed) {
      service->NewButtonEvent(aGamepad.gamepadHandle, aIndex, aPressed);
      aGamepad.buttons[aIndex] = aPressed;
    }
  };

  // Nintendo face buttons map to the Standard Gamepad by physical position.
  setButton(BUTTON_INDEX_PRIMARY, rb & 0x04);         // B (bottom)
  setButton(BUTTON_INDEX_SECONDARY, rb & 0x08);       // A (right)
  setButton(BUTTON_INDEX_TERTIARY, rb & 0x01);        // Y (left)
  setButton(BUTTON_INDEX_QUATERNARY, rb & 0x02);      // X (top)
  setButton(BUTTON_INDEX_LEFT_SHOULDER, lb & 0x40);   // L
  setButton(BUTTON_INDEX_RIGHT_SHOULDER, rb & 0x40);  // R
  setButton(BUTTON_INDEX_LEFT_TRIGGER, lb & 0x80);    // ZL
  setButton(BUTTON_INDEX_RIGHT_TRIGGER, rb & 0x80);   // ZR
  setButton(BUTTON_INDEX_BACK_SELECT, sb & 0x01);     // Minus
  setButton(BUTTON_INDEX_START, sb & 0x02);           // Plus
  setButton(BUTTON_INDEX_LEFT_THUMBSTICK, sb & 0x08);
  setButton(BUTTON_INDEX_RIGHT_THUMBSTICK, sb & 0x04);
  setButton(BUTTON_INDEX_DPAD_UP, lb & 0x02);
  setButton(BUTTON_INDEX_DPAD_DOWN, lb & 0x01);
  setButton(BUTTON_INDEX_DPAD_LEFT, lb & 0x08);
  setButton(BUTTON_INDEX_DPAD_RIGHT, lb & 0x04);
  setButton(BUTTON_INDEX_META, sb & 0x10);      // Home
  setButton(BUTTON_INDEX_META + 1, sb & 0x20);  // Capture

  // Each stick is two 12-bit values packed across three bytes.
  const uint16_t lx = aData[6] | ((aData[7] & 0x0f) << 8);
  const uint16_t ly = (aData[8] << 4) | (aData[7] >> 4);
  const uint16_t rx = aData[9] | ((aData[10] & 0x0f) << 8);
  const uint16_t ry = (aData[11] << 4) | (aData[10] >> 4);

  auto withinDeadzone = [](uint16_t aX, uint16_t aY) {
    const double dx = static_cast<double>(aX) - kSwitchStickCenter;
    const double dy = static_cast<double>(aY) - kSwitchStickCenter;
    return dx * dx + dy * dy <
           static_cast<double>(kSwitchStickDeadzone) * kSwitchStickDeadzone;
  };
  const bool leftDead = withinDeadzone(lx, ly);
  const bool rightDead = withinDeadzone(rx, ry);

  auto setAxis = [&](uint32_t aIndex, double aValue) {
    if (aIndex < aGamepad.axes.Length() &&
        aGamepad.axes[aIndex].value != aValue) {
      service->NewAxisMoveEvent(aGamepad.gamepadHandle, aIndex, aValue);
      aGamepad.axes[aIndex].value = aValue;
    }
  };
  // The Standard Gamepad uses +down for the Y axes, so invert them.
  setAxis(AXIS_INDEX_LEFT_STICK_X, leftDead ? 0.0 : NormalizeSwitchAxis(lx));
  setAxis(AXIS_INDEX_LEFT_STICK_Y, leftDead ? 0.0 : -NormalizeSwitchAxis(ly));
  setAxis(AXIS_INDEX_RIGHT_STICK_X, rightDead ? 0.0 : NormalizeSwitchAxis(rx));
  setAxis(AXIS_INDEX_RIGHT_STICK_Y, rightDead ? 0.0 : -NormalizeSwitchAxis(ry));
}

void WindowsGamepadService::ParseEightBitDoEnhancedReport(Gamepad& aGamepad,
                                                          const BYTE* aData) {
  // Report 0x04 layout: [1]=hat, [2..5]=left X/Y and right X/Y, [6]=right
  // trigger, [7]=left trigger, [8..9]=buttons.  The values are fed to the
  // remapper at the raw indices report 0x03 uses: the buttons in the same bit
  // order, the sticks on X/Y/Z/Rz, the hat, and the triggers on Simulation
  // Accelerator/Brake.
  const uint16_t buttons = aData[8] | (aData[9] << 8);
  for (uint32_t i = 0; i < aGamepad.numButtons && i < 16; i++) {
    const bool pressed = buttons & (1 << i);
    if (aGamepad.buttons[i] != pressed) {
      aGamepad.remapper->RemapButtonEvent(aGamepad.gamepadHandle, i, pressed);
      aGamepad.buttons[i] = pressed;
    }
  }

  auto setAxis = [&](uint32_t aIndex, double aValue) {
    if (aIndex < aGamepad.axes.Length() &&
        aGamepad.axes[aIndex].value != aValue) {
      aGamepad.remapper->RemapAxisMoveEvent(aGamepad.gamepadHandle, aIndex,
                                            aValue);
      aGamepad.axes[aIndex].value = aValue;
    }
  };
  setAxis(0, ScaleAxis(aData[2], 0, 255));
  setAxis(1, ScaleAxis(aData[3], 0, 255));
  setAxis(2, ScaleAxis(aData[4], 0, 255));
  setAxis(5, ScaleAxis(aData[5], 0, 255));
  // A centered hat (outside 0..7) scales past 1, which FetchDpadFromAxis
  // treats as released.
  setAxis(kHatSwitchUsage - kAxisMinimumUsageNumber, ScaleAxis(aData[1], 0, 7));
  setAxis(kAcceleratorUsage - kAxisMinimumUsageNumber,
          ScaleAxis(aData[6], 0, 255));
  setAxis(kBrakeUsage - kAxisMinimumUsageNumber, ScaleAxis(aData[7], 0, 255));
}

bool WindowsGamepadService::HandleRawInput(HRAWINPUT handle) {
  if (!mHID) {
    return false;
  }

  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
    return false;
  }

  // First, get data from the handle
  UINT size;
  GetRawInputData(handle, RID_INPUT, nullptr, &size, sizeof(RAWINPUTHEADER));
  nsTArray<uint8_t> data(size);
  data.SetLength(size);
  if (GetRawInputData(handle, RID_INPUT, data.Elements(), &size,
                      sizeof(RAWINPUTHEADER)) == kRawInputError) {
    return false;
  }
  PRAWINPUT raw = reinterpret_cast<PRAWINPUT>(data.Elements());

  Gamepad* gamepad = nullptr;
  for (unsigned i = 0; i < mGamepads.Length(); i++) {
    if (mGamepads[i].type == kRawInputGamepad &&
        mGamepads[i].handle == raw->header.hDevice) {
      gamepad = &mGamepads[i];
      break;
    }
  }
  if (gamepad == nullptr) {
    return false;
  }

  // The Switch Pro's report descriptor doesn't describe its 0x30 full report,
  // so parse it directly rather than via HidP_*.
  if (gamepad->isSwitchPro && raw->data.hid.dwSizeHid >= 12 &&
      raw->data.hid.bRawData[0] == kSwitchProFullReportId) {
    ParseSwitchProReport(*gamepad, raw->data.hid.bRawData);
    return true;
  }

  if (static_cast<GamepadId>((gamepad->vendorId << 16) | gamepad->productId) ==
          GamepadId::kVendor2dc8Product6006 &&
      raw->data.hid.dwSizeHid >= kEightBitDoEnhancedReportMinLength &&
      raw->data.hid.bRawData[0] == kEightBitDoEnhancedReportId) {
    ParseEightBitDoEnhancedReport(*gamepad, raw->data.hid.bRawData);
    return true;
  }

  PCHAR report = reinterpret_cast<PCHAR>(raw->data.hid.bRawData);
  const ULONG reportLength = raw->data.hid.dwSizeHid;
  nsTArray<char> basicReport;
  if (IsDualshock4(*gamepad) && reportLength > kDualshock4BluetoothOffset &&
      raw->data.hid.bRawData[0] == kDualshock4BluetoothReportId) {
    TranslateDualshock4BluetoothReport(raw->data.hid.bRawData, reportLength,
                                       basicReport);
    report = basicReport.Elements();
  }

  // Second, get the preparsed data
  nsTArray<uint8_t> parsedbytes;
  if (!GetPreparsedData(raw->header.hDevice, parsedbytes)) {
    return false;
  }
  PHIDP_PREPARSED_DATA parsed =
      reinterpret_cast<PHIDP_PREPARSED_DATA>(parsedbytes.Elements());

  // Get all the pressed buttons.
  nsTArray<USAGE> usages(gamepad->numButtons);
  usages.SetLength(gamepad->numButtons);
  ULONG usageLength = gamepad->numButtons;
  if (mHID.mHidP_GetUsages(HidP_Input, kButtonUsagePage, 0, usages.Elements(),
                           &usageLength, parsed, report,
                           reportLength) != HIDP_STATUS_SUCCESS) {
    return false;
  }

  nsTArray<bool> buttons(gamepad->numButtons);
  buttons.SetLength(gamepad->numButtons);
  // If we don't zero out the buttons array first, sometimes it can reuse
  // values.
  memset(buttons.Elements(), 0, gamepad->numButtons * sizeof(bool));

  for (unsigned i = 0; i < usageLength; i++) {
    // The button index in usages may be larger than what we detected when
    // enumerating gamepads. If so, warn and continue.
    //
    // Usage ID of 0 is reserved, so it should always be 1 or higher.
    if (NS_WARN_IF((usages[i] - 1u) >= buttons.Length())) {
      continue;
    }
    buttons[usages[i] - 1u] = true;
  }

  // The Amazon Luna controller over Bluetooth LE uses the Xbox BLE button
  // layout, except that Home and the Action (view) button are reported on the
  // Consumer page, so they are folded into the button slots the Xbox layout
  // uses for them.
  if (static_cast<GamepadId>((gamepad->vendorId << 16) | gamepad->productId) ==
          GamepadId::kAmazonProductLuna &&
      gamepad->numButtons > kXboxBluetoothHomeButton) {
    USAGE consumerUsages[4];
    ULONG consumerLength = std::size(consumerUsages);
    if (mHID.mHidP_GetUsages(HidP_Input, kConsumerUsagePage, 0, consumerUsages,
                             &consumerLength, parsed, report,
                             reportLength) == HIDP_STATUS_SUCCESS) {
      for (ULONG i = 0; i < consumerLength; i++) {
        if (consumerUsages[i] == kHomeUsage) {
          buttons[kXboxBluetoothHomeButton] = true;
        } else if (consumerUsages[i] == kBackUsage) {
          buttons[kXboxBluetoothBackButton] = true;
        }
      }
    } else {
      buttons[kXboxBluetoothHomeButton] =
          gamepad->buttons[kXboxBluetoothHomeButton];
      buttons[kXboxBluetoothBackButton] =
          gamepad->buttons[kXboxBluetoothBackButton];
    }
  }

  for (unsigned i = 0; i < gamepad->numButtons; i++) {
    if (gamepad->buttons[i] != buttons[i]) {
      gamepad->remapper->RemapButtonEvent(gamepad->gamepadHandle, i,
                                          buttons[i]);
      gamepad->buttons[i] = buttons[i];
    }
  }

  // Get all axis values.
  for (unsigned i = 0; i < gamepad->numAxes; i++) {
    if (!gamepad->axes[i].active) {
      continue;
    }
    double new_value;
    if (gamepad->axes[i].caps.LogicalMin < 0) {
      LONG value;
      if (mHID.mHidP_GetScaledUsageValue(
              HidP_Input, gamepad->axes[i].caps.UsagePage, 0,
              gamepad->axes[i].caps.Range.UsageMin, &value, parsed, report,
              reportLength) != HIDP_STATUS_SUCCESS) {
        continue;
      }
      new_value = ScaleAxis(value, gamepad->axes[i].caps.LogicalMin,
                            gamepad->axes[i].caps.LogicalMax);
    } else {
      ULONG value;
      if (mHID.mHidP_GetUsageValue(HidP_Input, gamepad->axes[i].caps.UsagePage,
                                   0, gamepad->axes[i].caps.Range.UsageMin,
                                   &value, parsed, report,
                                   reportLength) != HIDP_STATUS_SUCCESS) {
        continue;
      }

      new_value = ScaleAxis(value, gamepad->axes[i].caps.LogicalMin,
                            gamepad->axes[i].caps.LogicalMax);
    }
    if (gamepad->axes[i].value != new_value) {
      gamepad->remapper->RemapAxisMoveEvent(gamepad->gamepadHandle, i,
                                            new_value);
      gamepad->axes[i].value = new_value;
    }
  }

  gamepad->remapper->ProcessTouchData(gamepad->gamepadHandle,
                                      reinterpret_cast<const uint8_t*>(report),
                                      reportLength);

  return true;
}

void WindowsGamepadService::SetLightIndicatorColor(
    const Tainted<GamepadHandle>& aGamepadHandle,
    const Tainted<uint32_t>& aLightColorIndex, const uint8_t& aRed,
    const uint8_t& aGreen, const uint8_t& aBlue) {
  // We get aControllerIdx from GamepadPlatformService::AddGamepad(),
  // It begins from 1 and is stored at Gamepad.id.
  const Gamepad* gamepad = (MOZ_FIND_AND_VALIDATE(
      aGamepadHandle, list_item.gamepadHandle == aGamepadHandle, mGamepads));
  if (!gamepad) {
    MOZ_ASSERT(false);
    return;
  }

  RefPtr<GamepadRemapper> remapper = gamepad->remapper;
  if (!remapper ||
      MOZ_IS_VALID(aLightColorIndex,
                   remapper->GetLightIndicatorCount() <= aLightColorIndex)) {
    MOZ_ASSERT(false);
    return;
  }

  nsTArray<uint8_t> report;
  remapper->GetLightColorReport(aRed, aGreen, aBlue, report);
  WriteOutputReport(report);
}

Gamepad* WindowsGamepadService::GetHapticGamepad(GamepadHandle aGamepadHandle) {
  for (auto& gamepad : mGamepads) {
    if ((gamepad.type == kXInputGamepad || gamepad.type == kWGIGamepad) &&
        gamepad.gamepadHandle == aGamepadHandle) {
      return &gamepad;
    }
  }
  return nullptr;
}

void WindowsGamepadService::ApplyHapticMotors(const Gamepad& aGamepad,
                                              bool aOn) {
  const double strong = aOn ? aGamepad.mHapticStrong : 0.0;
  const double weak = aOn ? aGamepad.mHapticWeak : 0.0;
#ifdef MOZ_GAMEPAD_HAS_WGI
  if (aGamepad.type == kWGIGamepad) {
    if (aGamepad.wgiGamepad) {
      WGI::GamepadVibration vibration = {};
      vibration.LeftMotor = strong;
      vibration.RightMotor = weak;
      vibration.LeftTrigger = aOn ? aGamepad.mHapticLeftTrigger : 0.0;
      vibration.RightTrigger = aOn ? aGamepad.mHapticRightTrigger : 0.0;
      aGamepad.wgiGamepad->put_Vibration(vibration);
    }
    return;
  }
#endif
  if (mXInput.mXInputSetState) {
    XINPUT_VIBRATION vibration = {};
    vibration.wLeftMotorSpeed = static_cast<WORD>(strong * 0xffff);
    vibration.wRightMotorSpeed = static_cast<WORD>(weak * 0xffff);
    mXInput.mXInputSetState(aGamepad.userIndex, &vibration);
  }
}

void WindowsGamepadService::StopMotors(const Gamepad& aGamepad) {
  ApplyHapticMotors(aGamepad, false);
}

void WindowsGamepadService::CancelActiveHaptic(Gamepad& aGamepad,
                                               GamepadHapticsResult aResult) {
  if (!aGamepad.mHasActiveHaptic) {
    return;
  }
  if (aGamepad.mHapticTimer) {
    aGamepad.mHapticTimer->Cancel();
    aGamepad.mHapticTimer = nullptr;
  }
  StopMotors(aGamepad);
  aGamepad.mHasActiveHaptic = false;
  aGamepad.mHapticMotorsOn = false;

  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (service) {
    service->ResolveHapticPromise(aGamepad.mActiveHapticToken, aResult);
  }
}

void WindowsGamepadService::ArmHapticTimer(Gamepad& aGamepad,
                                           uint32_t aDelayMs) {
  if (aGamepad.mHapticTimer) {
    aGamepad.mHapticTimer->Cancel();
  }
  const GamepadHandle handle = aGamepad.gamepadHandle;
  const uint64_t token = aGamepad.mActiveHapticToken;
  NS_NewTimerWithCallback(
      getter_AddRefs(aGamepad.mHapticTimer),
      [self = this, handle, token](nsITimer*) {
        self->OnHapticTimer(handle, token);
      },
      aDelayMs, nsITimer::TYPE_ONE_SHOT, "GamepadHapticTimer"_ns);
}

void WindowsGamepadService::OnHapticTimer(GamepadHandle aGamepadHandle,
                                          uint64_t aToken) {
  MOZ_ASSERT(NS_GetCurrentThread() == gMonitorThread);
  Gamepad* gamepad = GetHapticGamepad(aGamepadHandle);
  if (!gamepad || !gamepad->mHasActiveHaptic ||
      gamepad->mActiveHapticToken != aToken) {
    return;
  }

  if (!gamepad->mHapticMotorsOn) {
    // The startDelay has elapsed: run the motors for the effect's duration.
    ApplyHapticMotors(*gamepad, true);
    gamepad->mHapticMotorsOn = true;
    ArmHapticTimer(*gamepad, gamepad->mHapticDurationMs);
    return;
  }

  // The effect's duration has elapsed: stop the motors and resolve "complete".
  StopMotors(*gamepad);
  gamepad->mHasActiveHaptic = false;
  gamepad->mHapticMotorsOn = false;
  gamepad->mHapticTimer = nullptr;

  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (service) {
    service->ResolveHapticPromise(aToken, GamepadHapticsResult::Complete);
  }
}

void WindowsGamepadService::PlayHapticEffect(GamepadHandle aGamepadHandle,
                                             uint32_t aHapticIndex,
                                             const GamepadHapticEffect& aEffect,
                                             uint64_t aToken) {
  MOZ_ASSERT(NS_GetCurrentThread() == gMonitorThread);
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();

  // A standard gamepad exposes a single haptic actuator, at index 0.
  Gamepad* found = GetHapticGamepad(aGamepadHandle);
  bool canRumble = found && aHapticIndex == 0;
  if (canRumble) {
#ifdef MOZ_GAMEPAD_HAS_WGI
    canRumble = found->type == kWGIGamepad
                    ? (found->wgiGamepad != nullptr)
                    : (mXInput.mXInputSetState != nullptr);
#else
    canRumble = mXInput.mXInputSetState != nullptr;
#endif
  }
  if (!canRumble) {
    if (service) {
      service->ResolveHapticPromise(aToken, GamepadHapticsResult::Complete);
    }
    return;
  }
  Gamepad& gamepad = *found;

  // A new effect preempts any effect currently playing on this actuator.
  CancelActiveHaptic(gamepad, GamepadHapticsResult::Preempted);

  gamepad.mHapticStrong = aEffect.StrongMagnitude();
  gamepad.mHapticWeak = aEffect.WeakMagnitude();
  gamepad.mHapticLeftTrigger = aEffect.LeftTrigger();
  gamepad.mHapticRightTrigger = aEffect.RightTrigger();
  gamepad.mHapticDurationMs = aEffect.DurationMs();
  const uint32_t startDelayMs = aEffect.StartDelayMs();

  gamepad.mActiveHapticToken = aToken;
  gamepad.mHasActiveHaptic = true;

  if (startDelayMs > 0) {
    gamepad.mHapticMotorsOn = false;
    ArmHapticTimer(gamepad, startDelayMs);
  } else {
    ApplyHapticMotors(gamepad, true);
    gamepad.mHapticMotorsOn = true;
    ArmHapticTimer(gamepad, gamepad.mHapticDurationMs);
  }
}

void WindowsGamepadService::StopHapticEffect(GamepadHandle aGamepadHandle,
                                             uint64_t aToken) {
  MOZ_ASSERT(NS_GetCurrentThread() == gMonitorThread);
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();

  Gamepad* found = GetHapticGamepad(aGamepadHandle);
  if (found) {
    CancelActiveHaptic(*found, GamepadHapticsResult::Preempted);
  }
  // Resolve reset()'s own promise.
  if (service) {
    service->ResolveHapticPromise(aToken, GamepadHapticsResult::Complete);
  }
}

size_t WindowsGamepadService::WriteOutputReport(
    const nsTArray<uint8_t>& aReport) {
  DCHECK(!aReport.IsEmpty());
  if (!mHidHandle) return 0;

  nsAutoHandle eventHandle(::CreateEvent(nullptr, FALSE, FALSE, nullptr));
  OVERLAPPED overlapped = {0};
  overlapped.hEvent = eventHandle;

  // Doing an asynchronous write to allows us to time out
  // if the write takes too long.
  DWORD bytesWritten = 0;
  BOOL writeSuccess =
      ::WriteFile(mHidHandle, static_cast<const void*>(aReport.Elements()),
                  aReport.Length(), &bytesWritten, &overlapped);
  if (!writeSuccess) {
    DWORD error = ::GetLastError();
    if (error == ERROR_IO_PENDING) {
      // Wait for the write to complete. This causes WriteOutputReport to behave
      // synchronously but with a timeout.
      DWORD wait_object = ::WaitForSingleObject(overlapped.hEvent, 100);
      if (wait_object == WAIT_OBJECT_0) {
        if (!::GetOverlappedResult(mHidHandle, &overlapped, &bytesWritten,
                                   TRUE)) {
          return 0;
        }
      } else {
        // Wait failed, or the timeout was exceeded before the write completed.
        // Cancel the write request.
        if (::CancelIo(mHidHandle)) {
          wait_object = ::WaitForSingleObject(overlapped.hEvent, INFINITE);
          MOZ_ASSERT(wait_object == WAIT_OBJECT_0);
        }
      }
    }
  }
  return writeSuccess ? bytesWritten : 0;
}

void WindowsGamepadService::Startup() {
#ifdef MOZ_GAMEPAD_HAS_WGI
  InitializeWGI();
  RegisterWGIEvents();
#endif
  ScanForDevices();
}

void WindowsGamepadService::Shutdown() { Cleanup(); }

void WindowsGamepadService::Cleanup() {
#ifdef MOZ_GAMEPAD_HAS_WGI
  UnregisterWGIEvents();
#endif
  mIsXInputMonitoring = false;
  if (mDirectInputTimer) {
    mDirectInputTimer->Cancel();
  }
  if (mXInputTimer) {
    mXInputTimer->Cancel();
  }
  if (mDeviceChangeTimer) {
    mDeviceChangeTimer->Cancel();
  }

  for (Gamepad& gamepad : mGamepads) {
    CancelActiveHaptic(gamepad, GamepadHapticsResult::Preempted);
  }
  mGamepads.Clear();
}

void WindowsGamepadService::DevicesChanged(bool aIsStablizing) {
  GLOG(("DevicesChanged: stabilizing=%s", aIsStablizing ? "yes" : "no"));
  if (aIsStablizing) {
    mDeviceChangeTimer->Cancel();
    mDeviceChangeTimer->InitWithNamedFuncCallback(
        DevicesChangeCallback, this, kDevicesChangedStableDelay,
        nsITimer::TYPE_ONE_SHOT, "DevicesChangeCallback"_ns);
  } else {
    ScanForDevices();
  }
}

bool RegisterRawInput(HWND hwnd, bool enable) {
  nsTArray<RAWINPUTDEVICE> rid(std::size(kUsagePages));
  rid.SetLength(std::size(kUsagePages));

  for (unsigned i = 0; i < rid.Length(); i++) {
    rid[i].usUsagePage = kUsagePages[i].usagePage;
    rid[i].usUsage = kUsagePages[i].usage;
    rid[i].dwFlags =
        enable ? RIDEV_EXINPUTSINK | RIDEV_DEVNOTIFY : RIDEV_REMOVE;
    rid[i].hwndTarget = hwnd;
  }

  if (!RegisterRawInputDevices(rid.Elements(), rid.Length(),
                               sizeof(RAWINPUTDEVICE))) {
    return false;
  }
  return true;
}

static LRESULT CALLBACK GamepadWindowProc(HWND hwnd, UINT msg, WPARAM wParam,
                                          LPARAM lParam) {
  const unsigned int DBT_DEVICEARRIVAL = 0x8000;
  const unsigned int DBT_DEVICEREMOVECOMPLETE = 0x8004;
  const unsigned int DBT_DEVNODES_CHANGED = 0x7;

  switch (msg) {
    case WM_DEVICECHANGE:
      if (wParam == DBT_DEVICEARRIVAL || wParam == DBT_DEVICEREMOVECOMPLETE ||
          wParam == DBT_DEVNODES_CHANGED) {
        if (gService) {
          gService->DevicesChanged(true);
        }
      }
      break;
    case WM_INPUT:
      if (gService) {
        gService->HandleRawInput(reinterpret_cast<HRAWINPUT>(lParam));
      }
      break;
  }
  return DefWindowProc(hwnd, msg, wParam, lParam);
}

class StartWindowsGamepadServiceRunnable final : public Runnable {
 public:
  StartWindowsGamepadServiceRunnable()
      : Runnable("StartWindowsGamepadServiceRunnable") {}

  NS_IMETHOD Run() override {
    MOZ_ASSERT(NS_GetCurrentThread() == gMonitorThread);
    gService = new WindowsGamepadService();
    gService->Startup();

    if (sHWnd == nullptr) {
      WNDCLASSW wc;
      HMODULE hSelf = GetModuleHandle(nullptr);

      if (!GetClassInfoW(hSelf, L"MozillaGamepadClass", &wc)) {
        ZeroMemory(&wc, sizeof(WNDCLASSW));
        wc.hInstance = hSelf;
        wc.lpfnWndProc = GamepadWindowProc;
        wc.lpszClassName = L"MozillaGamepadClass";
        RegisterClassW(&wc);
      }

      sHWnd = CreateWindowW(L"MozillaGamepadClass", L"Gamepad Watcher", 0, 0, 0,
                            0, 0, nullptr, nullptr, hSelf, nullptr);
      RegisterRawInput(sHWnd, true);
    }

    // Explicitly start the message loop
    gService->StartMessageLoop();

    return NS_OK;
  }

 private:
  ~StartWindowsGamepadServiceRunnable() = default;
};

class StopWindowsGamepadServiceRunnable final : public Runnable {
 public:
  StopWindowsGamepadServiceRunnable()
      : Runnable("StopWindowsGamepadServiceRunnable") {}

  NS_IMETHOD Run() override {
    MOZ_ASSERT(NS_GetCurrentThread() == gMonitorThread);
    if (sHWnd) {
      RegisterRawInput(sHWnd, false);
      DestroyWindow(sHWnd);
      sHWnd = nullptr;
    }

    gService->Shutdown();
    delete gService;
    gService = nullptr;

    return NS_OK;
  }

 private:
  ~StopWindowsGamepadServiceRunnable() = default;
};

}  // namespace

namespace mozilla::dom {

using namespace mozilla::ipc;

void StartGamepadMonitoring() {
  AssertIsOnBackgroundThread();

  if (gMonitorThread || gService) {
    return;
  }
  sIsShutdown = false;
  NS_NewNamedThread("Gamepad", getter_AddRefs(gMonitorThread));
  gMonitorThread->Dispatch(new StartWindowsGamepadServiceRunnable(),
                           NS_DISPATCH_NORMAL);
}

void StopGamepadMonitoring() {
  AssertIsOnBackgroundThread();

  if (sIsShutdown) {
    return;
  }
  sIsShutdown = true;
  gMonitorThread->Dispatch(new StopWindowsGamepadServiceRunnable(),
                           NS_DISPATCH_NORMAL);
  gMonitorThread->Shutdown();
  gMonitorThread = nullptr;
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

static void ResolveHapticTokenComplete(uint64_t aToken) {
  RefPtr<GamepadPlatformService> svc =
      GamepadPlatformService::GetParentService();
  if (svc) {
    svc->ResolveHapticPromise(aToken, GamepadHapticsResult::Complete);
  }
}

// The handle and index are only used to look up the target device on the
// monitor thread; they never index memory, so they are untainted here. They
// must be untainted before capture because Tainted<> cannot be copied into a
// lambda.  The XInput path ignores the trigger magnitudes.
void PlayGamepadHapticEffect(const Tainted<GamepadHandle>& aHandle,
                             const Tainted<uint32_t>& aHapticIndex,
                             const GamepadHapticEffect& aEffect,
                             uint64_t aToken) {
  if (!gMonitorThread) {
    ResolveHapticTokenComplete(aToken);
    return;
  }
  const GamepadHandle handle = MOZ_NO_VALIDATE(
      aHandle, "Only used for a device-list lookup on the monitor thread.");
  const uint32_t hapticIndex = MOZ_NO_VALIDATE(
      aHapticIndex,
      "Only used for a device-list lookup on the monitor thread.");
  gMonitorThread->Dispatch(
      NS_NewRunnableFunction("PlayGamepadHapticEffect",
                             [handle, hapticIndex, aEffect, aToken]() {
                               if (gService) {
                                 gService->PlayHapticEffect(handle, hapticIndex,
                                                            aEffect, aToken);
                               } else {
                                 ResolveHapticTokenComplete(aToken);
                               }
                             }),
      NS_DISPATCH_NORMAL);
}

void StopGamepadHapticEffect(const Tainted<GamepadHandle>& aHandle,
                             const Tainted<uint32_t>&, uint64_t aToken) {
  if (!gMonitorThread) {
    ResolveHapticTokenComplete(aToken);
    return;
  }
  const GamepadHandle handle = MOZ_NO_VALIDATE(
      aHandle, "Only used for a device-list lookup on the monitor thread.");
  gMonitorThread->Dispatch(
      NS_NewRunnableFunction("StopGamepadHapticEffect",
                             [handle, aToken]() {
                               if (gService) {
                                 gService->StopHapticEffect(handle, aToken);
                               } else {
                                 ResolveHapticTokenComplete(aToken);
                               }
                             }),
      NS_DISPATCH_NORMAL);
}

}  // namespace mozilla::dom
