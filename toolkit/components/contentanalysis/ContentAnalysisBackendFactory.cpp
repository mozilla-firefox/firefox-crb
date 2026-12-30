/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "ContentAnalysisBackend.h"
#include "ExternalAgentBackend.h"
#ifdef MOZ_ENTERPRISE
#  include "WasmModuleBackend.h"
#endif

#include "mozilla/RefPtr.h"
#include "mozilla/StaticPrefs_browser.h"

namespace mozilla::contentanalysis {

already_AddRefed<ContentAnalysisBackend> CreateBackend() {
#ifdef MOZ_ENTERPRISE
  if (StaticPrefs::browser_contentanalysis_use_wasm_backend()) {
    return MakeAndAddRef<WasmModuleBackend>();
  }
#endif
  return MakeAndAddRef<ExternalAgentBackend>();
}

}  // namespace mozilla::contentanalysis
