/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_DelayedFileDrop_h
#define mozilla_dom_DelayedFileDrop_h

#include <utility>

#include "mozilla/Maybe.h"
#include "mozilla/MozPromise.h"
#include "mozilla/RefPtr.h"
#include "nsCOMPtr.h"
#include "nsISupportsImpl.h"
#include "nsString.h"
#include "nsTArray.h"
#include "nsTHashSet.h"

class nsIArray;
class nsIDragSession;
class nsILoadContext;
class nsIPrincipal;
class nsITransferable;

namespace mozilla::dom {

class FileBlobImpl;

// The data of a drop that includes cloud files placeholders. Their real size is
// only known once they are hydrated, which can take as long as downloading
// them, so the drop is held back in the content process in the meantime.
//
// This keeps its own copy of the data, as the parent process drag session ends
// before the drop is delivered.
class DelayedFileDrop final {
 public:
  NS_INLINE_DECL_REFCOUNTING(DelayedFileDrop)

  // Returns null if the session has no files that need hydration.
  static already_AddRefed<DelayedFileDrop> MaybeCreate(
      nsIDragSession* aSession, nsILoadContext* aLoadContext);

  // Replaces the placeholders in aTransferables by blobs that report the size
  // from the file attributes, so that serializing them does not hydrate them.
  static void UseUnhydratedSizes(nsIArray* aTransferables);

  // Hydrates the placeholders on a background thread. If aAllowedFilePaths is
  // given, other files are left alone. Always resolves, on the main thread.
  RefPtr<GenericPromise> Hydrate(
      Maybe<nsTHashSet<nsString>>&& aAllowedFilePaths);

  nsIArray* Transferables() const { return mTransferables; }
  nsIPrincipal* TriggeringPrincipal() const { return mTriggeringPrincipal; }
  Maybe<nsTHashSet<nsString>> TakeAllowedFilePaths() {
    return std::move(mAllowedFilePaths);
  }

 private:
  DelayedFileDrop(nsIArray* aTransferables, nsIPrincipal* aTriggeringPrincipal);
  ~DelayedFileDrop();

  const nsCOMPtr<nsIArray> mTransferables;
  const nsCOMPtr<nsIPrincipal> mTriggeringPrincipal;
  Maybe<nsTHashSet<nsString>> mAllowedFilePaths;
};

}  // namespace mozilla::dom

#endif  // mozilla_dom_DelayedFileDrop_h
