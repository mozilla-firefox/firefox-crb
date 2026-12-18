/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "NotifyUtils.h"

#include "mozilla/StaticPrefs_dom.h"
#include "mozilla/dom/quota/NotifyUtilsCommon.h"
#include "nsHashPropertyBag.h"
#include "nsString.h"

namespace mozilla::dom::indexedDB {

void NotifyDatabaseWorkStarted() {
  if (!StaticPrefs::dom_indexedDB_testing()) {
    return;
  }

  quota::NotifyObserversOnMainThread("IndexedDB::DatabaseWorkStarted");
}

void NotifyIdleMaintenanceStarted() {
  if (StaticPrefs::dom_indexedDB_testing()) {
    quota::NotifyObserversOnMainThread("IndexedDB::IdleMaintenanceStarted");
  }
}

void NotifyCheckpoint(const nsAString& aDatabaseName, const nsACString& aMode,
                      const int32_t aSynchronous) {
  if (!StaticPrefs::dom_indexedDB_testing_checkpointNotifications()) {
    return;
  }

  quota::NotifyObserversOnMainThread(
      "IndexedDB::Checkpoint",
      [databaseName = nsString(aDatabaseName), mode = nsCString(aMode),
       aSynchronous]() -> already_AddRefed<nsISupports> {
        auto bag = MakeRefPtr<nsHashPropertyBag>();

        MOZ_ALWAYS_SUCCEEDS(
            bag->SetPropertyAsAString(u"databaseName"_ns, databaseName));
        MOZ_ALWAYS_SUCCEEDS(bag->SetPropertyAsACString(u"mode"_ns, mode));
        MOZ_ALWAYS_SUCCEEDS(
            bag->SetPropertyAsInt32(u"synchronous"_ns, aSynchronous));

        nsCOMPtr<nsISupports> subject =
            static_cast<nsIWritablePropertyBag*>(bag.get());
        return subject.forget();
      });
}

}  // namespace mozilla::dom::indexedDB
