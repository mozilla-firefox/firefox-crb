/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.gecko.media;

import android.content.Context;
import android.content.ContextWrapper;
import android.os.Build;

/**
 * Prevents Media3 from creating a metrics session in an isolated process, even when platform
 * diagnostics are disabled. Hides the metrics service and preserves this wrapper when Media3
 * normalizes the application context.
 */
final class NoMediaMetricsServiceContext extends ContextWrapper {
  NoMediaMetricsServiceContext(final Context applicationContext) {
    super(applicationContext);
  }

  @Override
  public Context getApplicationContext() {
    return this;
  }

  @Override
  public Object getSystemService(final String name) {
    // The media metrics service was added in Android 12 (API 31).
    return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && MEDIA_METRICS_SERVICE.equals(name)
        ? null
        : super.getSystemService(name);
  }
}
