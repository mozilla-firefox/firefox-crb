/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/*
 * LinuxGamepadService: An evdev backend for the GamepadService.
 *
 * Ref: https://www.kernel.org/doc/html/latest/input/gamepad.html
 */
#include <fcntl.h>
#include <glib.h>
#include <linux/input.h>
#include <stdint.h>
#include <stdio.h>
#include <sys/ioctl.h>
#include <unistd.h>

#include <algorithm>
#include <cstddef>

#include "mozilla/Sprintf.h"
#include "mozilla/Tainting.h"
#include "mozilla/UdevLib.h"
#include "mozilla/UniquePtr.h"
#include "mozilla/dom/GamepadHandle.h"
#include "mozilla/dom/GamepadMonitoring.h"
#include "mozilla/dom/GamepadPlatformService.h"
#include "mozilla/dom/GamepadRemapping.h"
#include "nsCOMPtr.h"
#include "nsITimer.h"
#include "nsThreadUtils.h"
#include "nscore.h"

#define BITS_PER_LONG ((sizeof(unsigned long)) * 8)
#define BITS_TO_LONGS(x) (((x) + BITS_PER_LONG - 1) / BITS_PER_LONG)

namespace {

using namespace mozilla::dom;
using mozilla::udev_device;
using mozilla::udev_enumerate;
using mozilla::udev_lib;
using mozilla::udev_list_entry;
using mozilla::udev_monitor;
using mozilla::UniquePtr;

static const char kEvdevPath[] = "/dev/input/event";

static inline bool TestBit(const unsigned long* arr, size_t bit) {
  return !!(arr[bit / BITS_PER_LONG] & (1LL << (bit % BITS_PER_LONG)));
}

static inline double ScaleAxis(const input_absinfo& info, int value) {
  return 2.0 * (value - info.minimum) / (double)(info.maximum - info.minimum) -
         1.0;
}

static_assert(kMaxHapticDurationMs <= UINT16_MAX,
              "the evdev ff_replay length and delay fields are 16-bit");

// TODO: should find a USB identifier for each device so we can
// provide something that persists across connect/disconnect cycles.
struct Gamepad {
  GamepadHandle handle;
  bool isStandardGamepad = false;
  RefPtr<GamepadRemapper> remapper = nullptr;
  guint source_id = UINT_MAX;
  char idstring[256] = {0};
  char devpath[PATH_MAX] = {0};
  uint8_t key_map[KEY_CNT] = {0};
  uint8_t abs_map[ABS_CNT] = {0};
  // Indexed by EV_ABS code. minimum == maximum means the axis has no usable
  // range, i.e. LoadAbsInfo() never accepted it.
  input_absinfo abs_info[ABS_CNT] = {};

  // Force-feedback (FF_RUMBLE) state. ff_fd is a writable fd to the event node,
  // open only when the device supports rumble. ff_effect_id is the id of the
  // currently uploaded effect, or -1 when none. active_haptic_token is the
  // deferred-result token of the playing effect (kNoHapticToken for a legacy
  // pulse()).
  int ff_fd = -1;
  int16_t ff_effect_id = -1;
  bool has_active_haptic = false;
  uint64_t active_haptic_token = 0;
  nsCOMPtr<nsITimer> haptic_timer;

  ~Gamepad() {
    // Closing the fd makes the kernel drop any uploaded effect.
    if (ff_fd >= 0) {
      close(ff_fd);
    }
  }
};

// evdev admits key/abs codes up to KEY_MAX/ABS_MAX inclusive, so the maps must
// have KEY_CNT/ABS_CNT (== *_MAX + 1) entries to index every valid code.
static_assert(sizeof(Gamepad::key_map) > KEY_MAX,
              "key_map must hold every valid EV_KEY code (0..KEY_MAX)");
static_assert(sizeof(Gamepad::abs_map) > ABS_MAX,
              "abs_map must hold every valid EV_ABS code (0..ABS_MAX)");

static inline bool LoadAbsInfo(int fd, Gamepad* gamepad, uint16_t code) {
  MOZ_RELEASE_ASSERT(code < ABS_CNT);
  input_absinfo info{0};
  if (ioctl(fd, EVIOCGABS(code), &info) < 0) {
    return false;
  }
  if (info.minimum == info.maximum) {
    return false;
  }
  gamepad->abs_info[code] = info;
  return true;
}

class LinuxGamepadService {
 public:
  LinuxGamepadService() : mMonitor(nullptr), mMonitorSourceID(0) {}

  void Startup();
  void Shutdown();

  void PlayHapticEffect(GamepadHandle aHandle, uint32_t aHapticIndex,
                        double aStrongMagnitude, double aWeakMagnitude,
                        uint64_t aDuration, uint64_t aStartDelay,
                        uint64_t aToken);
  void StopHapticEffect(GamepadHandle aHandle, uint64_t aToken);

 private:
  Gamepad* FindGamepad(GamepadHandle aHandle);
  // Stop the playing effect and remove it from the device.
  void RemoveEffect(Gamepad& aGamepad);
  // Stop the playing effect and resolve its promise with aResult.
  void CancelActiveHaptic(Gamepad& aGamepad, GamepadHapticsResult aResult);
  // Timer callback: the effect's startDelay+duration elapsed.
  void OnHapticComplete(GamepadHandle aHandle, uint64_t aToken);

  void AddDevice(struct udev_device* dev);
  void RemoveDevice(struct udev_device* dev);
  void ScanForDevices();
  void AddMonitor();
  void RemoveMonitor();
  bool IsDeviceGamepad(struct udev_device* dev);
  bool IsXboxDevice(struct udev_device* aDev);
  void ReadUdevChange();

  // handler for data from /dev/input/eventN
  static gboolean OnGamepadData(GIOChannel* source, GIOCondition condition,
                                gpointer data);

  // handler for data from udev monitor
  static gboolean OnUdevMonitor(GIOChannel* source, GIOCondition condition,
                                gpointer data);

  udev_lib mUdev;
  struct udev_monitor* mMonitor;
  guint mMonitorSourceID;
  // Information about currently connected gamepads.
  AutoTArray<UniquePtr<Gamepad>, 4> mGamepads;
};

// singleton instance
LinuxGamepadService* gService MOZ_GUARDED_BY(mozilla::sMainThreadCapability) =
    nullptr;

void LinuxGamepadService::AddDevice(struct udev_device* dev) {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
    return;
  }

  const char* devpath = mUdev.udev_device_get_devnode(dev);
  if (!devpath) {
    return;
  }

  // Ensure that this device hasn't already been added.
  for (unsigned int i = 0; i < mGamepads.Length(); i++) {
    if (strcmp(mGamepads[i]->devpath, devpath) == 0) {
      return;
    }
  }

  auto gamepad = std::make_unique<Gamepad>();
  snprintf(gamepad->devpath, sizeof(gamepad->devpath), "%s", devpath);
  GIOChannel* channel = g_io_channel_new_file(devpath, "r", nullptr);
  if (!channel) {
    return;
  }

  g_io_channel_set_flags(channel, G_IO_FLAG_NONBLOCK, nullptr);
  g_io_channel_set_encoding(channel, nullptr, nullptr);
  g_io_channel_set_buffered(channel, FALSE);
  int fd = g_io_channel_unix_get_fd(channel);

  input_id id{0};
  if (ioctl(fd, EVIOCGID, &id) < 0) {
    return;
  }

  char name[128]{0};
  if (ioctl(fd, EVIOCGNAME(sizeof(name)), &name) < 0) {
    strcpy(name, "Unknown Device");
  }

  SprintfLiteral(gamepad->idstring, "%04" PRIx16 "-%04" PRIx16 "-%s", id.vendor,
                 id.product, name);

  unsigned long keyBits[BITS_TO_LONGS(KEY_CNT)] = {0};
  unsigned long absBits[BITS_TO_LONGS(ABS_CNT)] = {0};
  if (ioctl(fd, EVIOCGBIT(EV_KEY, sizeof(keyBits)), keyBits) < 0 ||
      ioctl(fd, EVIOCGBIT(EV_ABS, sizeof(absBits)), absBits) < 0) {
    return;
  }

  /* Here, we try to support even strange cases where proper semantic
   * BTN_GAMEPAD button are combined with arbitrary extra buttons. */

  /* These are mappings where the index is a CanonicalButtonIndex and the value
   * is an evdev code */
  const std::array<uint16_t, BUTTON_INDEX_COUNT> kStandardButtons = {
      /* BUTTON_INDEX_PRIMARY = */ BTN_SOUTH,
      /* BUTTON_INDEX_SECONDARY = */ BTN_EAST,
      /* BUTTON_INDEX_TERTIARY = */ BTN_WEST,
      /* BUTTON_INDEX_QUATERNARY = */ BTN_NORTH,
      /* BUTTON_INDEX_LEFT_SHOULDER = */ BTN_TL,
      /* BUTTON_INDEX_RIGHT_SHOULDER = */ BTN_TR,
      /* BUTTON_INDEX_LEFT_TRIGGER = */ BTN_TL2,
      /* BUTTON_INDEX_RIGHT_TRIGGER = */ BTN_TR2,
      /* BUTTON_INDEX_BACK_SELECT = */ BTN_SELECT,
      /* BUTTON_INDEX_START = */ BTN_START,
      /* BUTTON_INDEX_LEFT_THUMBSTICK = */ BTN_THUMBL,
      /* BUTTON_INDEX_RIGHT_THUMBSTICK = */ BTN_THUMBR,
      /* BUTTON_INDEX_DPAD_UP = */ BTN_DPAD_UP,
      /* BUTTON_INDEX_DPAD_DOWN = */ BTN_DPAD_DOWN,
      /* BUTTON_INDEX_DPAD_LEFT = */ BTN_DPAD_LEFT,
      /* BUTTON_INDEX_DPAD_RIGHT = */ BTN_DPAD_RIGHT,
      /* BUTTON_INDEX_META = */ BTN_MODE,
  };
  const std::array<uint16_t, AXIS_INDEX_COUNT> kStandardAxes = {
      /* AXIS_INDEX_LEFT_STICK_X = */ ABS_X,
      /* AXIS_INDEX_LEFT_STICK_Y = */ ABS_Y,
      /* AXIS_INDEX_RIGHT_STICK_X = */ ABS_RX,
      /* AXIS_INDEX_RIGHT_STICK_Y = */ ABS_RY,
  };

  /*
   * According to https://www.kernel.org/doc/html/latest/input/gamepad.html,
   * "All gamepads that follow the protocol described here map BTN_GAMEPAD",
   * so we can use it as a proxy for semantic buttons in general. If it's
   * enabled, we're probably going to be acting like a standard gamepad
   */
  uint32_t numButtons = 0;
  if (TestBit(keyBits, BTN_GAMEPAD)) {
    gamepad->isStandardGamepad = true;
    for (uint8_t button = 0; button < BUTTON_INDEX_COUNT; button++) {
      gamepad->key_map[kStandardButtons[button]] = button;
    }

    if (IsXboxDevice(dev)) {
      // The `xpad` and `microsoft` drivers for Xbox like gamepads map the
      // button labelled X to BTN_X (== BTN_NORTH) and the button labelled Y to
      // BTN_Y (== BTN_WEST). However, unlike Nintendo controllers (where X is
      // north and Y is west), Xbox gamepads have X on the left (west) and Y on
      // the top (north). We swap them here to provide consistent results to the
      // Gamepad API.

      std::swap(gamepad->key_map[BTN_WEST], gamepad->key_map[BTN_NORTH]);
    }

    numButtons = BUTTON_INDEX_COUNT;
  }

  // Now, go through the non-semantic buttons and handle them as extras
  for (uint16_t key = 0; key < KEY_CNT; key++) {
    // Skip standard buttons
    if (gamepad->isStandardGamepad &&
        std::find(kStandardButtons.begin(), kStandardButtons.end(), key) !=
            kStandardButtons.end()) {
      continue;
    }

    if (TestBit(keyBits, key)) {
      gamepad->key_map[key] = numButtons++;
    }
  }

  uint32_t numAxes = 0;
  if (gamepad->isStandardGamepad) {
    for (uint8_t i = 0; i < AXIS_INDEX_COUNT; i++) {
      gamepad->abs_map[kStandardAxes[i]] = i;
      LoadAbsInfo(fd, gamepad.get(), kStandardAxes[i]);
    }
    numAxes = AXIS_INDEX_COUNT;

    // These are not real axis and get remapped to buttons.
    LoadAbsInfo(fd, gamepad.get(), ABS_HAT0X);
    LoadAbsInfo(fd, gamepad.get(), ABS_HAT0Y);
  }

  for (uint16_t i = 0; i < ABS_CNT; ++i) {
    if (gamepad->isStandardGamepad &&
        (std::find(kStandardAxes.begin(), kStandardAxes.end(), i) !=
             kStandardAxes.end() ||
         i == ABS_HAT0X || i == ABS_HAT0Y)) {
      continue;
    }

    if (TestBit(absBits, i)) {
      if (LoadAbsInfo(fd, gamepad.get(), i)) {
        gamepad->abs_map[i] = numAxes++;
      }
    }
  }

  // If this is a standard gamepad and has exactly 2 extra axes that are mapped
  // to ABS_Z and ABS_RZ, then those are analog triggers and will be remapped.
  if (gamepad->isStandardGamepad && numAxes == (AXIS_INDEX_COUNT + 2) &&
      gamepad->abs_map[ABS_Z] && gamepad->abs_map[ABS_RZ]) {
    // Correct the number of axes reported.
    numAxes -= 2;

    // Disable discrete trigger buttons. Set BTN_TL2 and BTN_TR2 to an invalid
    // value that does not exist on the gamepad, so they won't trigger a button
    // press when you partially pull the trigger.
    gamepad->key_map[BTN_TL2] = 255;
    gamepad->key_map[BTN_TR2] = 255;
  }

  if (numAxes == 0) {
    NS_WARNING("Gamepad with zero axes detected?");
  }
  if (numButtons == 0) {
    NS_WARNING("Gamepad with zero buttons detected?");
  }

  // Report dual-rumble when the device supports FF_RUMBLE and its event node
  // can be opened writable (force feedback requires write access).
  uint32_t supportedHapticEffects = 0;
  unsigned long ffBits[BITS_TO_LONGS(FF_CNT)] = {0};
  if (ioctl(fd, EVIOCGBIT(EV_FF, sizeof(ffBits)), ffBits) >= 0 &&
      TestBit(ffBits, FF_RUMBLE)) {
    int ffFd = open(devpath, O_RDWR | O_CLOEXEC);
    if (ffFd >= 0) {
      gamepad->ff_fd = ffFd;
      supportedHapticEffects =
          GamepadHapticEffectTypeBit(GamepadHapticEffectType::Dual_rumble);
    }
  }

  // NOTE: This almost always true, so we basically never use the remapping
  // code.  The kernel DualShock4/DualSense drivers take this path, and report
  // the touchpad click on a separate touchpad input device, so there's no
  // trackpad button to classify here.
  if (gamepad->isStandardGamepad) {
    gamepad->handle = service->AddGamepad(
        gamepad->idstring, GamepadMappingType::Standard, numButtons, numAxes, 0,
        supportedHapticEffects, 0, 0);
  } else {
    bool defaultRemapper = false;
    RefPtr<GamepadRemapper> remapper =
        GetGamepadRemapper(id.vendor, id.product, defaultRemapper);
    MOZ_ASSERT(remapper);
    remapper->SetAxisCount(numAxes);
    remapper->SetButtonCount(numButtons);

    nsTArray<GamepadButtonTypeOverride> buttonTypeOverrides;
    remapper->GetButtonTypeOverrides(buttonTypeOverrides);
    gamepad->handle = service->AddGamepad(
        gamepad->idstring, remapper->GetMappingType(),
        remapper->GetButtonCount(), remapper->GetAxisCount(), 0,
        supportedHapticEffects, remapper->GetLightIndicatorCount(),
        remapper->GetTouchEventCount(), buttonTypeOverrides);
    gamepad->remapper = remapper.forget();
  }
  // TODO: Bug 1523355, implement gamepad lighindicator and touch for Linux.

  gamepad->source_id =
      g_io_add_watch(channel, GIOCondition(G_IO_IN | G_IO_ERR | G_IO_HUP),
                     OnGamepadData, gamepad.get());
  g_io_channel_unref(channel);

  mGamepads.AppendElement(std::move(gamepad));
}

void LinuxGamepadService::RemoveDevice(struct udev_device* dev) {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
    return;
  }

  const char* devpath = mUdev.udev_device_get_devnode(dev);
  if (!devpath) {
    return;
  }

  for (unsigned int i = 0; i < mGamepads.Length(); i++) {
    if (strcmp(mGamepads[i]->devpath, devpath) == 0) {
      auto gamepad = std::move(mGamepads[i]);
      mGamepads.RemoveElementAt(i);

      CancelActiveHaptic(*gamepad, GamepadHapticsResult::Preempted);
      g_source_remove(gamepad->source_id);
      service->RemoveGamepad(gamepad->handle);

      break;
    }
  }
}

void LinuxGamepadService::ScanForDevices() {
  struct udev_enumerate* en = mUdev.udev_enumerate_new(mUdev.udev);
  mUdev.udev_enumerate_add_match_subsystem(en, "input");
  mUdev.udev_enumerate_scan_devices(en);

  struct udev_list_entry* dev_list_entry;
  for (dev_list_entry = mUdev.udev_enumerate_get_list_entry(en);
       dev_list_entry != nullptr;
       dev_list_entry = mUdev.udev_list_entry_get_next(dev_list_entry)) {
    const char* path = mUdev.udev_list_entry_get_name(dev_list_entry);
    struct udev_device* dev =
        mUdev.udev_device_new_from_syspath(mUdev.udev, path);
    if (IsDeviceGamepad(dev)) {
      AddDevice(dev);
    }

    mUdev.udev_device_unref(dev);
  }

  mUdev.udev_enumerate_unref(en);
}

void LinuxGamepadService::AddMonitor() {
  // Add a monitor to watch for device changes
  mMonitor = mUdev.udev_monitor_new_from_netlink(mUdev.udev, "udev");
  if (!mMonitor) {
    // Not much we can do here.
    return;
  }
  mUdev.udev_monitor_filter_add_match_subsystem_devtype(mMonitor, "input",
                                                        nullptr);

  int monitor_fd = mUdev.udev_monitor_get_fd(mMonitor);
  GIOChannel* monitor_channel = g_io_channel_unix_new(monitor_fd);
  mMonitorSourceID = g_io_add_watch(monitor_channel,
                                    GIOCondition(G_IO_IN | G_IO_ERR | G_IO_HUP),
                                    OnUdevMonitor, nullptr);
  g_io_channel_unref(monitor_channel);

  mUdev.udev_monitor_enable_receiving(mMonitor);
}

void LinuxGamepadService::RemoveMonitor() {
  if (mMonitorSourceID) {
    g_source_remove(mMonitorSourceID);
    mMonitorSourceID = 0;
  }
  if (mMonitor) {
    mUdev.udev_monitor_unref(mMonitor);
    mMonitor = nullptr;
  }
}

void LinuxGamepadService::Startup() {
  // Don't bother starting up if libudev couldn't be loaded or initialized.
  if (!mUdev) {
    return;
  }

  AddMonitor();
  ScanForDevices();
}

void LinuxGamepadService::Shutdown() {
  for (unsigned int i = 0; i < mGamepads.Length(); i++) {
    g_source_remove(mGamepads[i]->source_id);
  }
  mGamepads.Clear();
  RemoveMonitor();
}

bool LinuxGamepadService::IsDeviceGamepad(struct udev_device* aDev) {
  if (!mUdev.udev_device_get_property_value(aDev, "ID_INPUT_JOYSTICK")) {
    return false;
  }

  const char* devpath = mUdev.udev_device_get_devnode(aDev);
  if (!devpath) {
    return false;
  }

  return strncmp(devpath, kEvdevPath, strlen(kEvdevPath)) == 0;
}

bool LinuxGamepadService::IsXboxDevice(struct udev_device* aDev) {
  const char* driver = nullptr;
  struct udev_device* p = mUdev.udev_device_get_parent(aDev);
  while (p && !driver) {
    driver = mUdev.udev_device_get_driver(p);
    p = mUdev.udev_device_get_parent(p);
  }
  if (!driver) {
    return false;
  }
  if (strcmp(driver, "xpad") == 0) {
    // Wired Xbox controllers and Xbox 360 wireless receivers
    return true;
  }
  if (strcmp(driver, "microsoft") == 0) {
    // Bluetooth Xbox controllers
    return true;
  }
  return false;
}

void LinuxGamepadService::ReadUdevChange() {
  struct udev_device* dev = mUdev.udev_monitor_receive_device(mMonitor);
  if (IsDeviceGamepad(dev)) {
    const char* action = mUdev.udev_device_get_action(dev);
    if (strcmp(action, "add") == 0) {
      AddDevice(dev);
    } else if (strcmp(action, "remove") == 0) {
      RemoveDevice(dev);
    }
  }
  mUdev.udev_device_unref(dev);
}

// static
gboolean LinuxGamepadService::OnGamepadData(GIOChannel* source,
                                            GIOCondition condition,
                                            gpointer data) {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (!service) {
    return TRUE;
  }
  auto* gamepad = static_cast<Gamepad*>(data);

  // TODO: remove gamepad?
  if (condition & (G_IO_ERR | G_IO_HUP)) {
    return FALSE;
  }

  while (true) {
    struct input_event event{};
    gsize count;
    GError* err = nullptr;
    if (g_io_channel_read_chars(source, (gchar*)&event, sizeof(event), &count,
                                &err) != G_IO_STATUS_NORMAL ||
        count == 0) {
      break;
    }

    switch (event.type) {
      case EV_KEY:
        // event.code comes from the device and is untrusted; bound it before
        // indexing key_map.
        if (event.code >= KEY_CNT) {
          continue;
        }
        if (gamepad->isStandardGamepad) {
          if (gamepad->key_map[event.code] == 255) {
            continue;
          }
          service->NewButtonEvent(gamepad->handle, gamepad->key_map[event.code],
                                  !!event.value);
        } else {
          gamepad->remapper->RemapButtonEvent(
              gamepad->handle, gamepad->key_map[event.code], !!event.value);
        }
        break;
      case EV_ABS: {
        // event.code comes from the device and is untrusted; bound it before
        // indexing abs_info and abs_map.
        if (event.code >= ABS_CNT) {
          continue;
        }
        const input_absinfo& absInfo = gamepad->abs_info[event.code];
        if (absInfo.minimum == absInfo.maximum) {
          continue;
        }

        double scaledValue = ScaleAxis(absInfo, event.value);
        if (gamepad->isStandardGamepad) {
          switch (event.code) {
            case ABS_HAT0X:
              service->NewButtonEvent(gamepad->handle, BUTTON_INDEX_DPAD_LEFT,
                                      AxisNegativeAsButton(scaledValue));
              service->NewButtonEvent(gamepad->handle, BUTTON_INDEX_DPAD_RIGHT,
                                      AxisPositiveAsButton(scaledValue));
              break;
            case ABS_HAT0Y:
              service->NewButtonEvent(gamepad->handle, BUTTON_INDEX_DPAD_UP,
                                      AxisNegativeAsButton(scaledValue));
              service->NewButtonEvent(gamepad->handle, BUTTON_INDEX_DPAD_DOWN,
                                      AxisPositiveAsButton(scaledValue));
              break;
            case ABS_Z: {
              const double value = AxisToButtonValue(scaledValue);
              service->NewButtonEvent(gamepad->handle,
                                      BUTTON_INDEX_LEFT_TRIGGER,
                                      value > BUTTON_THRESHOLD_VALUE, value);
              break;
            }
            case ABS_RZ: {
              const double value = AxisToButtonValue(scaledValue);
              service->NewButtonEvent(gamepad->handle,
                                      BUTTON_INDEX_RIGHT_TRIGGER,
                                      value > BUTTON_THRESHOLD_VALUE, value);
              break;
            }
            default:
              service->NewAxisMoveEvent(
                  gamepad->handle, gamepad->abs_map[event.code], scaledValue);
              break;
          }
        } else {
          gamepad->remapper->RemapAxisMoveEvent(
              gamepad->handle, gamepad->abs_map[event.code], scaledValue);
        }
      } break;
    }
  }

  return TRUE;
}

// static
gboolean LinuxGamepadService::OnUdevMonitor(GIOChannel* source,
                                            GIOCondition condition,
                                            gpointer data) {
  mozilla::AssertIsOnMainThread();

  if (!gService || condition & (G_IO_ERR | G_IO_HUP)) {
    return FALSE;
  }

  gService->ReadUdevChange();
  return TRUE;
}

Gamepad* LinuxGamepadService::FindGamepad(GamepadHandle aHandle) {
  for (auto& gamepad : mGamepads) {
    if (gamepad->handle == aHandle) {
      return gamepad.get();
    }
  }
  return nullptr;
}

void LinuxGamepadService::RemoveEffect(Gamepad& aGamepad) {
  if (aGamepad.ff_fd < 0 || aGamepad.ff_effect_id < 0) {
    return;
  }
  struct input_event stop{};
  stop.type = EV_FF;
  stop.code = aGamepad.ff_effect_id;
  stop.value = 0;
  if (write(aGamepad.ff_fd, &stop, sizeof(stop)) < 0) {
    // Best-effort stop; the effect is removed below regardless.
  }
  ioctl(aGamepad.ff_fd, EVIOCRMFF, aGamepad.ff_effect_id);
  aGamepad.ff_effect_id = -1;
}

void LinuxGamepadService::CancelActiveHaptic(Gamepad& aGamepad,
                                             GamepadHapticsResult aResult) {
  if (!aGamepad.has_active_haptic) {
    return;
  }
  if (aGamepad.haptic_timer) {
    aGamepad.haptic_timer->Cancel();
    aGamepad.haptic_timer = nullptr;
  }
  RemoveEffect(aGamepad);
  aGamepad.has_active_haptic = false;

  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (service) {
    service->ResolveHapticPromise(aGamepad.active_haptic_token, aResult);
  }
}

void LinuxGamepadService::OnHapticComplete(GamepadHandle aHandle,
                                           uint64_t aToken) {
  mozilla::AssertIsOnMainThread();
  Gamepad* gamepad = FindGamepad(aHandle);
  if (!gamepad || !gamepad->has_active_haptic ||
      gamepad->active_haptic_token != aToken) {
    return;
  }
  RemoveEffect(*gamepad);
  gamepad->has_active_haptic = false;
  gamepad->haptic_timer = nullptr;

  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  if (service) {
    service->ResolveHapticPromise(aToken, GamepadHapticsResult::Complete);
  }
}

void LinuxGamepadService::PlayHapticEffect(
    GamepadHandle aHandle, uint32_t aHapticIndex, double aStrongMagnitude,
    double aWeakMagnitude, uint64_t aDuration, uint64_t aStartDelay,
    uint64_t aToken) {
  mozilla::AssertIsOnMainThread();
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();

  // A standard gamepad exposes a single haptic actuator, at index 0.
  Gamepad* gamepad = FindGamepad(aHandle);
  if (!gamepad || gamepad->ff_fd < 0 || aHapticIndex != 0) {
    if (service) {
      service->ResolveHapticPromise(aToken, GamepadHapticsResult::Complete);
    }
    return;
  }

  // A new effect preempts any effect currently playing on this actuator.
  CancelActiveHaptic(*gamepad, GamepadHapticsResult::Preempted);

  const uint32_t durationMs =
      std::min<uint64_t>(aDuration, kMaxHapticDurationMs);
  const uint32_t startDelayMs =
      std::min<uint64_t>(aStartDelay, kMaxHapticDurationMs);

  // A zero replay.length plays until stopped, so a zero-duration effect only
  // waits out its start delay.
  if (durationMs > 0) {
    struct ff_effect effect{};
    effect.type = FF_RUMBLE;
    effect.id = -1;  // kernel assigns an id on upload
    effect.u.rumble.strong_magnitude =
        static_cast<uint16_t>(ClampHapticMagnitude(aStrongMagnitude) * 0xffff);
    effect.u.rumble.weak_magnitude =
        static_cast<uint16_t>(ClampHapticMagnitude(aWeakMagnitude) * 0xffff);
    effect.replay.length = static_cast<uint16_t>(durationMs);
    effect.replay.delay = static_cast<uint16_t>(startDelayMs);

    if (ioctl(gamepad->ff_fd, EVIOCSFF, &effect) < 0) {
      if (service) {
        service->ResolveHapticPromise(aToken, GamepadHapticsResult::Complete);
      }
      return;
    }
    gamepad->ff_effect_id = effect.id;

    struct input_event play{};
    play.type = EV_FF;
    play.code = effect.id;
    play.value = 1;
    if (write(gamepad->ff_fd, &play, sizeof(play)) < 0) {
      // Best-effort; the completion timer below still resolves the promise.
    }
  }

  gamepad->active_haptic_token = aToken;
  gamepad->has_active_haptic = true;

  // The kernel plays for replay.delay + replay.length, but evdev emits no
  // completion event, so resolve the promise and remove the effect on a timer.
  const GamepadHandle handle = gamepad->handle;
  NS_NewTimerWithCallback(
      getter_AddRefs(gamepad->haptic_timer),
      [handle, aToken](nsITimer*) {
        mozilla::AssertIsOnMainThread();
        if (gService) {
          gService->OnHapticComplete(handle, aToken);
        }
      },
      startDelayMs + durationMs, nsITimer::TYPE_ONE_SHOT, "GamepadHaptic"_ns);
}

void LinuxGamepadService::StopHapticEffect(GamepadHandle aHandle,
                                           uint64_t aToken) {
  mozilla::AssertIsOnMainThread();
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();

  Gamepad* gamepad = FindGamepad(aHandle);
  if (gamepad) {
    CancelActiveHaptic(*gamepad, GamepadHapticsResult::Preempted);
  }
  // Resolve reset()'s own promise.
  if (service) {
    service->ResolveHapticPromise(aToken, GamepadHapticsResult::Complete);
  }
}

}  // namespace

namespace mozilla::dom {

void StartGamepadMonitoring() {
  MOZ_ASSERT(!NS_IsMainThread());

  NS_DispatchToMainThread(NS_NewRunnableFunction("StartGamepadMonitoring", [] {
    AssertIsOnMainThread();
    if (!gService) {
      gService = new LinuxGamepadService();
      gService->Startup();
    }
  }));
}

void StopGamepadMonitoring() {
  MOZ_ASSERT(!NS_IsMainThread());

  NS_DispatchToMainThread(NS_NewRunnableFunction("StopGamepadMonitoring", [] {
    AssertIsOnMainThread();
    if (gService) {
      gService->Shutdown();
      delete gService;
      gService = nullptr;
    }
  }));
}

void SetGamepadLightIndicatorColor(const Tainted<GamepadHandle>& aGamepadHandle,
                                   const Tainted<uint32_t>& aLightColorIndex,
                                   const uint8_t& aRed, const uint8_t& aGreen,
                                   const uint8_t& aBlue) {
  // TODO: Bug 1523355.
  NS_WARNING("Linux doesn't support gamepad light indicator.");
}

static void ResolveHapticTokenComplete(uint64_t aToken) {
  RefPtr<GamepadPlatformService> svc =
      GamepadPlatformService::GetParentService();
  if (svc) {
    svc->ResolveHapticPromise(aToken, GamepadHapticsResult::Complete);
  }
}

// The handle and index are only used to look up the target device on the main
// thread; they never index memory, so they are untainted here. They must be
// untainted before capture because Tainted<> cannot be copied into a lambda.
// Only dual-rumble is supported, so aEffectType is ignored.
void PlayGamepadHapticEffect(const Tainted<GamepadHandle>& aHandle,
                             const Tainted<uint32_t>& aHapticIndex,
                             GamepadHapticEffectType, uint64_t aDuration,
                             uint64_t aStartDelay, double aStrongMagnitude,
                             double aWeakMagnitude, double, double,
                             uint64_t aToken) {
  const GamepadHandle handle = MOZ_NO_VALIDATE(
      aHandle, "Only used for a device-list lookup on the main thread.");
  const uint32_t hapticIndex = MOZ_NO_VALIDATE(
      aHapticIndex, "Only used for a device-list lookup on the main thread.");
  NS_DispatchToMainThread(NS_NewRunnableFunction(
      "PlayGamepadHapticEffect", [handle, hapticIndex, aDuration, aStartDelay,
                                  aStrongMagnitude, aWeakMagnitude, aToken] {
        AssertIsOnMainThread();
        if (gService) {
          gService->PlayHapticEffect(handle, hapticIndex, aStrongMagnitude,
                                     aWeakMagnitude, aDuration, aStartDelay,
                                     aToken);
        } else {
          ResolveHapticTokenComplete(aToken);
        }
      }));
}

void StopGamepadHapticEffect(const Tainted<GamepadHandle>& aHandle,
                             const Tainted<uint32_t>&, uint64_t aToken) {
  const GamepadHandle handle = MOZ_NO_VALIDATE(
      aHandle, "Only used for a device-list lookup on the main thread.");
  NS_DispatchToMainThread(
      NS_NewRunnableFunction("StopGamepadHapticEffect", [handle, aToken] {
        AssertIsOnMainThread();
        if (gService) {
          gService->StopHapticEffect(handle, aToken);
        } else {
          ResolveHapticTokenComplete(aToken);
        }
      }));
}

}  // namespace mozilla::dom
