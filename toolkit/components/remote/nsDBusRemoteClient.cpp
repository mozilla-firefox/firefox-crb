/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "nsDBusRemoteClient.h"
#include "RemoteUtils.h"
#include "nsAppRunner.h"
#include "mozilla/XREAppData.h"
#include "mozilla/Logging.h"
#include "mozilla/Base64.h"
#include "nsPrintfCString.h"
#include "mozilla/GUniquePtr.h"
#include "nsAppShell.h"

#include <dbus/dbus.h>

#undef LOG
#ifdef MOZ_LOGGING
static mozilla::LazyLogModule sRemoteLm("nsDBusRemoteClient");
#  define LOG(str, ...) \
    MOZ_LOG(sRemoteLm, mozilla::LogLevel::Debug, (str, ##__VA_ARGS__))
#else
#  define LOG(...)
#endif

using namespace mozilla;

nsDBusRemoteClient::nsDBusRemoteClient(nsACString& aStartupToken,
                                       bool aBlocking)
    : mStartupToken(aStartupToken), mBlocking(aBlocking) {
  LOG("nsDBusRemoteClient::nsDBusRemoteClient");
}

nsDBusRemoteClient::~nsDBusRemoteClient() {
  LOG("nsDBusRemoteClient::~nsDBusRemoteClient");
}

nsresult nsDBusRemoteClient::SendCommandLine(const char* /*aProgram*/,
                                             const char* aProfile, int32_t argc,
                                             const char** argv,
                                             bool /*aRaise*/) {
  // aRaise is unused on this platform.
  NS_ENSURE_TRUE(aProfile, NS_ERROR_INVALID_ARG);

  LOG("nsDBusRemoteClient::SendCommandLine");

  int commandLineLength;
  mozilla::UniquePtr<char[]> commandLine = ConstructCommandLine(
      argc, argv,
      mStartupToken.IsEmpty() ? nullptr
                              : PromiseFlatCString(mStartupToken).get(),
      &commandLineLength);
  if (!commandLine) {
    LOG("  failed to create command line");
    return NS_ERROR_FAILURE;
  }

  nsresult rv =
      DoSendDBusCommandLine(aProfile, commandLine.get(), commandLineLength);

  LOG("DoSendDBusCommandLine %s", NS_SUCCEEDED(rv) ? "OK" : "FAILED");
  return rv;
}

bool nsDBusRemoteClient::GetRemoteDestinationName(const char* aProgram,
                                                  const char* aProfile,
                                                  nsCString& aDestinationName) {
  // We have a profile name - just create the destination.
  // D-Bus names can contain only [a-z][A-Z][0-9]_
  // characters so adjust the profile string properly.
  nsAutoCString profileName;
  nsresult rv = mozilla::Base64Encode(nsAutoCString(aProfile), profileName);
  NS_ENSURE_SUCCESS(rv, false);

  mozilla::XREAppData::SanitizeNameForDBus(profileName);

  aDestinationName =
      nsPrintfCString("org.mozilla.%s.%s", aProgram, profileName.get());
  if (aDestinationName.Length() > DBUS_MAXIMUM_NAME_LENGTH)
    aDestinationName.Truncate(DBUS_MAXIMUM_NAME_LENGTH);

  if (!g_dbus_is_name(aDestinationName.get())) {
    // We don't have a valid busName yet - try to create a default one.
    aDestinationName =
        nsPrintfCString("org.mozilla.%s.%s", aProgram, "default");
    if (!g_dbus_is_name(aDestinationName.get())) {
      // We failed completely to get a valid bus name - just quit.
      LOG("  failed to validate profile DBus name");
      return false;
    }
  }

  return true;
}

nsresult nsDBusRemoteClient::DoSendDBusCommandLine(const char* aProfile,
                                                   const char* aBuffer,
                                                   int aLength) {
  LOG("nsDBusRemoteClient::DoSendDBusCommandLine()");

  if (!gAppData) {
    return NS_ERROR_FAILURE;
  }

  nsAutoCString appName;
  gAppData->GetDBusAppName(appName);

  nsAutoCString destinationName;
  if (!GetRemoteDestinationName(appName.get(), aProfile, destinationName)) {
    LOG("  failed to get remote destination name");
    return NS_ERROR_FAILURE;
  }

  nsAutoCString pathName;
  pathName = nsPrintfCString("/org/mozilla/%s/Remote", appName.get());

  if (!g_variant_is_object_path(pathName.get())) {
    LOG("  failed to validate path name");
    return NS_ERROR_FAILURE;
  }

  nsAutoCString remoteInterfaceName;
  remoteInterfaceName = nsPrintfCString("org.mozilla.%s", appName.get());

  LOG("  DBus destination: %s\n", destinationName.get());
  LOG("  DBus path: %s\n", pathName.get());
  LOG("  DBus interface: %s\n", remoteInterfaceName.get());

  nsAppShell::DBusConnectionCheck();
  GUniquePtr<GError> error;
  RefPtr<GDBusConnection> connection = dont_AddRef(
      g_bus_get_sync(G_BUS_TYPE_SESSION, nullptr, getter_Transfers(error)));
  if (!connection) {
    LOG("  failed to get DBus session bus: %s", error->message);
    return NS_ERROR_FAILURE;
  }

  GVariant* commandLine =
      g_variant_new_fixed_array(G_VARIANT_TYPE_BYTE, aBuffer, aLength, 1);
  GVariant* params = g_variant_new_tuple(&commandLine, 1);

  if (!mBlocking) {
    // The target instance may be blocked waiting on us, so only the bus
    // daemon is queried synchronously and OpenURL is sent without waiting.
    RefPtr<GVariant> hasOwner = dont_AddRef(g_dbus_connection_call_sync(
        connection, "org.freedesktop.DBus", "/org/freedesktop/DBus",
        "org.freedesktop.DBus", "NameHasOwner",
        g_variant_new("(s)", destinationName.get()), G_VARIANT_TYPE("(b)"),
        G_DBUS_CALL_FLAGS_NONE, -1, nullptr, getter_Transfers(error)));
    gboolean owned = false;
    if (hasOwner) {
      g_variant_get(hasOwner, "(b)", &owned);
    }
    if (!owned) {
      LOG("  no running instance");
      g_variant_unref(g_variant_ref_sink(params));
      return NS_ERROR_NOT_AVAILABLE;
    }

    g_dbus_connection_call(
        connection, destinationName.get(), pathName.get(),
        remoteInterfaceName.get(), "OpenURL", params, nullptr,
        G_DBUS_CALL_FLAGS_NONE, -1, nullptr,
        [](GObject* aSource, GAsyncResult* aResult, gpointer) {
          GUniquePtr<GError> error;
          RefPtr<GVariant> reply = dont_AddRef(g_dbus_connection_call_finish(
              G_DBUS_CONNECTION(aSource), aResult, getter_Transfers(error)));
          if (!reply) {
            LOG("  failed to OpenURL: %s", error->message);
          }
        },
        nullptr);
    return NS_OK;
  }

  RefPtr<GVariant> reply = dont_AddRef(g_dbus_connection_call_sync(
      connection, destinationName.get(), pathName.get(),
      remoteInterfaceName.get(), "OpenURL", params, nullptr,
      G_DBUS_CALL_FLAGS_NONE, -1, nullptr, getter_Transfers(error)));
#ifdef MOZ_LOGGING
  if (!reply) {
    LOG("  failed to OpenURL: %s", error->message);
  }
#endif

  return reply ? NS_OK : NS_ERROR_NOT_AVAILABLE;
}
