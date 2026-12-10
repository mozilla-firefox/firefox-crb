/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef MOZILLA_WIDGET_LSB_UTILS_H
#define MOZILLA_WIDGET_LSB_UTILS_H

#include "nsString.h"

namespace mozilla {
namespace widget {
namespace lsb {

// Fetches the distribution's ID, description, release and codename.
// Returns false if neither os-release nor lsb_release gave usable data;
// the outputs are left untouched then.
//
// Thread-safe. The first call reads os-release (/etc, then /usr/lib) and
// runs lsb_release if that lacks ID, PRETTY_NAME or a version; later calls
// return the same result.
bool GetLSBRelease(nsACString& aDistributor, nsACString& aDescription,
                   nsACString& aRelease, nsACString& aCodename);

}  // namespace lsb
}  // namespace widget
}  // namespace mozilla

#endif  // MOZILLA_WIDGET_LSB_UTILS_H
