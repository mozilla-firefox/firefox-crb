/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_net_AIChromeURI_h
#define mozilla_net_AIChromeURI_h

class nsIURI;

namespace mozilla::net {

/**
 * Whether aURI is an ai: URL under /_chrome/. Those only ever serve packaged
 * chrome files, never Cache content, and never a document page script can
 * reach.
 */
bool IsAIChromeURI(nsIURI* aURI);

}  // namespace mozilla::net

#endif  // mozilla_net_AIChromeURI_h
