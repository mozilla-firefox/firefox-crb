/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

#ifndef _nsZipDataStream_h_
#define _nsZipDataStream_h_

#include "nsZipWriter.h"
#include "nsIOutputStream.h"
#include "nsISerialEventTarget.h"
#include "nsIThreadRetargetableStreamListener.h"

class nsZipDataStream final : public nsIThreadRetargetableStreamListener {
 public:
  NS_DECL_THREADSAFE_ISUPPORTS
  NS_DECL_NSIREQUESTOBSERVER
  NS_DECL_NSISTREAMLISTENER
  NS_DECL_NSITHREADRETARGETABLESTREAMLISTENER

  nsZipDataStream() = default;

  /**
   * @param aDeliveryTarget if non-null, the request's OnDataAvailable calls
   *        are retargeted to it when the request starts, so that the entry's
   *        data is checksummed, compressed and written there.
   */
  nsresult Init(nsZipWriter* aWriter, nsIOutputStream* aStream,
                nsZipHeader* aHeader, int32_t aCompression,
                nsISerialEventTarget* aDeliveryTarget = nullptr);

  nsresult ReadStream(nsIInputStream* aStream);

 private:
  ~nsZipDataStream() = default;

  nsCOMPtr<nsIStreamListener> mOutput;
  nsCOMPtr<nsIOutputStream> mStream;
  RefPtr<nsZipWriter> mWriter;
  RefPtr<nsZipHeader> mHeader;
  nsCOMPtr<nsISerialEventTarget> mDeliveryTarget;

  nsresult CompleteEntry();
  nsresult ProcessData(nsIRequest* aRequest, nsISupports* aContext,
                       char* aBuffer, uint64_t aOffset, uint32_t aCount);
};

#endif
