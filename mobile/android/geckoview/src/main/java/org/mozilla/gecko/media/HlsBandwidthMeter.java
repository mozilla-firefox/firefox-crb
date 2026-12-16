/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.gecko.media;

import android.content.Context;
import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.upstream.DefaultBandwidthMeter;
import java.util.OptionalInt;

@OptIn(markerClass = UnstableApi.class)
final class HlsBandwidthMeter {
  // Match the native HLSNetworkMode; these are not Media3 network-type values.
  static final int MODE_DISCONNECTED = 0;
  static final int MODE_UNKNOWN = 1;
  static final int MODE_ETHERNET = 2;
  static final int MODE_USB = 3;
  static final int MODE_WIFI = 4;
  static final int MODE_WIMAX = 5;
  static final int MODE_MOBILE = 6;

  private HlsBandwidthMeter() {}

  static DefaultBandwidthMeter create(
      final Context context, final boolean inIsolatedProcess, final OptionalInt initialMode) {
    // A null context prevents NetworkTypeObserver from registering a receiver in isolated
    // processes.
    final DefaultBandwidthMeter meter =
        new DefaultBandwidthMeter.Builder(inIsolatedProcess ? null : context)
            .setResetOnNetworkTypeChange(true)
            .build();
    if (inIsolatedProcess) {
      initialMode.ifPresent(mode -> applyNetworkMode(meter, mode));
    }
    return meter;
  }

  static void applyNetworkMode(final DefaultBandwidthMeter meter, final int mode) {
    // Media3 intends this for tests, but its Android network observer cannot run in isolated
    // processes. Supplying Gecko's state here retains Media3's estimate and sample-history resets
    // on network changes without duplicating its bandwidth measurement logic.
    // https://developer.android.com/reference/androidx/media3/exoplayer/upstream/DefaultBandwidthMeter#setNetworkTypeOverride(int)
    meter.setNetworkTypeOverride(toMedia3NetworkType(mode));
  }

  static @C.NetworkType int toMedia3NetworkType(final int mode) {
    switch (mode) {
      case MODE_DISCONNECTED:
        return C.NETWORK_TYPE_OFFLINE;
      case MODE_WIFI:
        return C.NETWORK_TYPE_WIFI;
      case MODE_ETHERNET:
        return C.NETWORK_TYPE_ETHERNET;
      case MODE_MOBILE:
        return C.NETWORK_TYPE_CELLULAR_UNKNOWN;
      case MODE_WIMAX:
        return C.NETWORK_TYPE_4G;
      default:
        return C.NETWORK_TYPE_UNKNOWN;
    }
  }
}
