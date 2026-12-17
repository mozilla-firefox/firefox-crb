/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef DOM_INDEXEDDB_NOTIFYUTILS_H_
#define DOM_INDEXEDDB_NOTIFYUTILS_H_

#include <cstdint>

#include "nsStringFwd.h"

namespace mozilla::dom::indexedDB {

void NotifyDatabaseWorkStarted();
void NotifyIdleMaintenanceStarted();

// Notifies "IndexedDB::Checkpoint" with an nsIPropertyBag2 subject holding
// databaseName, mode (the wal_checkpoint argument) and synchronous (the
// PRAGMA synchronous value the checkpoint runs with).
void NotifyCheckpoint(const nsAString& aDatabaseName, const nsACString& aMode,
                      int32_t aSynchronous);

}  // namespace mozilla::dom::indexedDB

#endif  // DOM_INDEXEDDB_NOTIFYUTILS_H_
