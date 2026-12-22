/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "DelayedFileDrop.h"

#include "mozilla/ErrorResult.h"
#include "mozilla/FileHydration.h"
#include "mozilla/dom/DataTransfer.h"
#include "mozilla/dom/DataTransferItem.h"
#include "mozilla/dom/DataTransferItemList.h"
#include "mozilla/dom/FileBlobImpl.h"
#include "nsArrayUtils.h"
#include "nsIArray.h"
#include "nsIDragSession.h"
#include "nsIFile.h"
#include "nsILoadContext.h"
#include "nsIPrincipal.h"
#include "nsITransferable.h"
#include "nsIVariant.h"
#include "nsThreadUtils.h"

namespace mozilla::dom {

static bool HasPlaceholder(DataTransfer* aDataTransfer) {
  DataTransferItemList* items = aDataTransfer->Items();
  for (uint32_t i = 0; i < items->MozItemCount(); ++i) {
    for (const RefPtr<DataTransferItem>& item : *items->MozItemsAt(i)) {
      if (item->Kind() != DataTransferItem::KIND_FILE) {
        continue;
      }
      nsCOMPtr<nsIVariant> variant = item->DataNoSecurityCheck();
      nsCOMPtr<nsISupports> data;
      if (!variant ||
          NS_FAILED(variant->GetAsISupports(getter_AddRefs(data)))) {
        continue;
      }
      nsCOMPtr<nsIFile> file = do_QueryInterface(data);
      if (file && FileNeedsHydration(file)) {
        return true;
      }
    }
  }
  return false;
}

template <typename Callback>
static void ForEachPlaceholder(nsIArray* aTransferables, Callback&& aCallback) {
  uint32_t length = 0;
  if (!aTransferables || NS_FAILED(aTransferables->GetLength(&length))) {
    return;
  }
  for (uint32_t i = 0; i < length; ++i) {
    nsCOMPtr<nsITransferable> transferable =
        do_QueryElementAt(aTransferables, i);
    nsCOMPtr<nsISupports> data;
    if (!transferable || NS_FAILED(transferable->GetTransferData(
                             kFileMime, getter_AddRefs(data)))) {
      continue;
    }
    nsCOMPtr<nsIFile> file = do_QueryInterface(data);
    if (file && FileNeedsHydration(file)) {
      aCallback(transferable, file);
    }
  }
}

static void UseUnhydratedSize(nsITransferable* aTransferable, nsIFile* aFile) {
  int64_t size;
  nsAutoString name;
  if (NS_FAILED(aFile->GetFileSize(&size)) || size < 0 ||
      NS_FAILED(aFile->GetLeafName(name))) {
    return;
  }
  // A void content type is looked up lazily.
  RefPtr<BlobImpl> blob = new FileBlobImpl(name, VoidString(), size, aFile);
  (void)NS_WARN_IF(NS_FAILED(aTransferable->SetTransferData(kFileMime, blob)));
}

DelayedFileDrop::DelayedFileDrop(nsIArray* aTransferables,
                                 nsIPrincipal* aTriggeringPrincipal)
    : mTransferables(aTransferables),
      mTriggeringPrincipal(aTriggeringPrincipal) {}

DelayedFileDrop::~DelayedFileDrop() = default;

/* static */
already_AddRefed<DelayedFileDrop> DelayedFileDrop::MaybeCreate(
    nsIDragSession* aSession, nsILoadContext* aLoadContext) {
  MOZ_ASSERT(XRE_IsParentProcess());
  RefPtr<DataTransfer> dataTransfer = aSession->GetDataTransfer();
  if (!dataTransfer || !HasPlaceholder(dataTransfer)) {
    return nullptr;
  }

  nsCOMPtr<nsIArray> transferables =
      dataTransfer->GetTransferables(aLoadContext);
  if (!transferables) {
    return nullptr;
  }

  nsCOMPtr<nsIPrincipal> principal;
  aSession->GetTriggeringPrincipal(getter_AddRefs(principal));
  return do_AddRef(new DelayedFileDrop(transferables, principal));
}

/* static */
void DelayedFileDrop::UseUnhydratedSizes(nsIArray* aTransferables) {
  ForEachPlaceholder(aTransferables, UseUnhydratedSize);
}

RefPtr<GenericPromise> DelayedFileDrop::Hydrate(
    Maybe<nsTHashSet<nsString>>&& aAllowedFilePaths) {
  MOZ_ASSERT(NS_IsMainThread());

  mAllowedFilePaths = std::move(aAllowedFilePaths);

  nsTArray<RefPtr<FileBlobImpl>> blobs;
  ForEachPlaceholder(
      mTransferables, [&](nsITransferable* aTransferable, nsIFile* aFile) {
        nsAutoString path;
        if (mAllowedFilePaths && (NS_FAILED(aFile->GetPath(path)) ||
                                  !mAllowedFilePaths->Contains(path))) {
          UseUnhydratedSize(aTransferable, aFile);
          return;
        }
        RefPtr<FileBlobImpl> blob = new FileBlobImpl(aFile);
        if (NS_WARN_IF(NS_FAILED(aTransferable->SetTransferData(
                kFileMime, static_cast<BlobImpl*>(blob.get()))))) {
          return;
        }
        blobs.AppendElement(std::move(blob));
      });

  auto promise = MakeRefPtr<GenericPromise::Private>(__func__);
  nsresult rv = NS_DispatchBackgroundTask(
      NS_NewRunnableFunction("DelayedFileDrop::Hydrate",
                             [promise, blobs = std::move(blobs)] {
                               for (const auto& blob : blobs) {
                                 // The blob keeps the size it reads here.
                                 IgnoredErrorResult error;
                                 blob->GetSize(error);
                               }
                               promise->Resolve(true, "DelayedFileDrop");
                             }),
      NS_DISPATCH_EVENT_MAY_BLOCK);
  if (NS_WARN_IF(NS_FAILED(rv))) {
    promise->Resolve(false, __func__);
  }
  return promise;
}

}  // namespace mozilla::dom
