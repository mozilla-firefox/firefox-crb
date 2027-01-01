/* -*- Mode: IDL; tab-width: 2; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * The origin of this IDL file is
 * https://wicg.github.io/storage-buckets/
 */

[SecureContext]
interface mixin NavigatorStorageBuckets {
  [SameObject, Pref="dom.storageBuckets.enabled"]
  readonly attribute StorageBucketManager storageBuckets;
};

[Exposed=(Window,Worker), SecureContext, Pref="dom.storageBuckets.enabled"]
interface StorageBucketManager {
  [NewObject]
  Promise<StorageBucket> open(DOMString name,
                              optional StorageBucketOptions options = {});

  [NewObject]
  Promise<sequence<DOMString>> keys();

  [NewObject]
  Promise<undefined> delete(DOMString name);
};

dictionary StorageBucketOptions {
  boolean persisted = false;
  unsigned long long quota;
  DOMHighResTimeStamp expires;
};

// The indexedDB, caches and getDirectory() members of the specification are
// not implemented yet.
[Exposed=(Window,Worker), SecureContext, Pref="dom.storageBuckets.enabled"]
interface StorageBucket {
  readonly attribute DOMString name;

  [Exposed=Window, NewObject]
  Promise<boolean> persist();

  [NewObject]
  Promise<boolean> persisted();

  [NewObject]
  Promise<StorageEstimate> estimate();

  [NewObject]
  Promise<undefined> setExpires(DOMHighResTimeStamp expires);

  [NewObject]
  Promise<DOMHighResTimeStamp?> expires();
};
