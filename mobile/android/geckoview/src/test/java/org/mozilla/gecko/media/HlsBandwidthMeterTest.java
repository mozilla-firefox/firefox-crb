/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.gecko.media;

import static org.junit.Assert.assertEquals;

import android.content.Context;
import android.content.ContextWrapper;
import android.net.Uri;
import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.ByteArrayDataSource;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.exoplayer.upstream.DefaultBandwidthMeter;
import java.time.Duration;
import java.util.Locale;
import java.util.OptionalInt;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.shadows.ShadowSystemClock;

@RunWith(RobolectricTestRunner.class)
@OptIn(markerClass = UnstableApi.class)
public class HlsBandwidthMeterTest {
  private static final long WIFI_ESTIMATE = 2_000_000L;
  private static final long ETHERNET_ESTIMATE = 8_000_000L;
  private static final long CELLULAR_ESTIMATE = 1_500_000L;
  private static final long MEASURED_BITRATE = 4_000_000L;
  private static final DataSpec DATA_SPEC =
      new DataSpec(Uri.parse("https://example.com/segment.ts"));
  private static final DataSource DATA_SOURCE = new ByteArrayDataSource(new byte[1]);

  private Locale mPreviousLocale;

  @Before
  public void setUp() {
    mPreviousLocale = Locale.getDefault();
    Locale.setDefault(Locale.US);
  }

  @After
  public void tearDown() {
    Locale.setDefault(mPreviousLocale);
  }

  @Test
  public void mapsNativeModes() {
    assertMapping(HlsBandwidthMeter.MODE_DISCONNECTED, C.NETWORK_TYPE_OFFLINE);
    assertMapping(HlsBandwidthMeter.MODE_WIFI, C.NETWORK_TYPE_WIFI);
    assertMapping(HlsBandwidthMeter.MODE_ETHERNET, C.NETWORK_TYPE_ETHERNET);
    assertMapping(HlsBandwidthMeter.MODE_MOBILE, C.NETWORK_TYPE_CELLULAR_UNKNOWN);
    assertMapping(HlsBandwidthMeter.MODE_WIMAX, C.NETWORK_TYPE_4G);
    assertMapping(HlsBandwidthMeter.MODE_UNKNOWN, C.NETWORK_TYPE_UNKNOWN);
    assertMapping(HlsBandwidthMeter.MODE_USB, C.NETWORK_TYPE_UNKNOWN);
    assertMapping(-1, C.NETWORK_TYPE_UNKNOWN);
    assertMapping(Integer.MAX_VALUE, C.NETWORK_TYPE_UNKNOWN);
  }

  @Test
  public void absentOrUnknownModeDoesNotAccessAndroidContext() {
    final Context restrictedContext =
        new ContextWrapper(RuntimeEnvironment.getApplication()) {
          @Override
          public Context getApplicationContext() {
            throw new AssertionError("Isolated meter must not access Android context");
          }
        };

    final DefaultBandwidthMeter absent =
        HlsBandwidthMeter.create(restrictedContext, true, OptionalInt.empty());
    final DefaultBandwidthMeter unknown =
        HlsBandwidthMeter.create(
            restrictedContext, true, OptionalInt.of(HlsBandwidthMeter.MODE_UNKNOWN));

    assertEquals(
        DefaultBandwidthMeter.DEFAULT_INITIAL_BITRATE_ESTIMATE, absent.getBitrateEstimate());
    assertEquals(absent.getBitrateEstimate(), unknown.getBitrateEstimate());
  }

  @Test
  public void initialWifiModeUsesLocaleSeedBeforeTransfers() {
    final DefaultBandwidthMeter expected =
        new DefaultBandwidthMeter.Builder(null).setInitialBitrateEstimate("US").build();
    // Use Media3's test override to obtain the expected country-specific seed.
    expected.setNetworkTypeOverride(C.NETWORK_TYPE_WIFI);
    final DefaultBandwidthMeter meter =
        HlsBandwidthMeter.create(
            RuntimeEnvironment.getApplication(), true, OptionalInt.of(HlsBandwidthMeter.MODE_WIFI));

    assertEquals(expected.getBitrateEstimate(), meter.getBitrateEstimate());
  }

  @Test
  public void normalProcessIgnoresSuppliedMode() {
    final Context context =
        new ContextWrapper(RuntimeEnvironment.getApplication()) {
          @Override
          public Context getApplicationContext() {
            return this;
          }

          @Override
          public Object getSystemService(final String name) {
            return CONNECTIVITY_SERVICE.equals(name) ? null : super.getSystemService(name);
          }
        };
    final DefaultBandwidthMeter meter =
        HlsBandwidthMeter.create(context, false, OptionalInt.of(HlsBandwidthMeter.MODE_WIFI));

    assertEquals(
        DefaultBandwidthMeter.DEFAULT_INITIAL_BITRATE_ESTIMATE, meter.getBitrateEstimate());
  }

  @Test
  public void genericCellularUsesUnknownSeed() {
    final DefaultBandwidthMeter meter = newMeter();

    apply(meter, HlsBandwidthMeter.MODE_MOBILE);

    assertEquals(CELLULAR_ESTIMATE, meter.getBitrateEstimate());
  }

  @Test
  public void transfersMeasureBandwidthWithoutAndroidContext() {
    final DefaultBandwidthMeter meter = newMeter();
    apply(meter, HlsBandwidthMeter.MODE_WIFI);

    measure(meter, 1_000_000, 2_000);

    assertEquals(MEASURED_BITRATE, meter.getBitrateEstimate());
  }

  @Test
  public void repeatedKnownTypePreservesMeasuredEstimate() {
    final DefaultBandwidthMeter meter = measuredWifiMeter();

    apply(meter, HlsBandwidthMeter.MODE_WIFI);

    assertEquals(MEASURED_BITRATE, meter.getBitrateEstimate());
  }

  @Test
  public void disconnectedAndUnknownPreserveMeasuredEstimate() {
    final DefaultBandwidthMeter meter = measuredWifiMeter();

    apply(meter, HlsBandwidthMeter.MODE_DISCONNECTED);
    assertEquals(MEASURED_BITRATE, meter.getBitrateEstimate());
    apply(meter, HlsBandwidthMeter.MODE_UNKNOWN);
    assertEquals(MEASURED_BITRATE, meter.getBitrateEstimate());
  }

  @Test
  public void recognizedChangeResetsEstimateAndSamplingHistory() {
    final DefaultBandwidthMeter meter = measuredWifiMeter();

    apply(meter, HlsBandwidthMeter.MODE_ETHERNET);
    assertEquals(ETHERNET_ESTIMATE, meter.getBitrateEstimate());
    measure(meter, 100_000, 1_000);
    assertEquals(ETHERNET_ESTIMATE, meter.getBitrateEstimate());
    measure(meter, 100_000, 1_000);
    assertEquals(800_000L, meter.getBitrateEstimate());
  }

  @Test
  public void reconnectingToSameKnownTypeResetsEstimate() {
    final DefaultBandwidthMeter meter = measuredWifiMeter();

    apply(meter, HlsBandwidthMeter.MODE_DISCONNECTED);
    apply(meter, HlsBandwidthMeter.MODE_WIFI);

    assertEquals(WIFI_ESTIMATE, meter.getBitrateEstimate());
  }

  @Test
  public void changeDuringTransferStartsNewSample() {
    final DefaultBandwidthMeter meter = newMeter();
    apply(meter, HlsBandwidthMeter.MODE_WIFI);
    meter.onTransferStart(DATA_SOURCE, DATA_SPEC, true);
    meter.onBytesTransferred(DATA_SOURCE, DATA_SPEC, true, 500_000);
    ShadowSystemClock.advanceBy(Duration.ofMillis(1_000));

    apply(meter, HlsBandwidthMeter.MODE_ETHERNET);
    meter.onBytesTransferred(DATA_SOURCE, DATA_SPEC, true, 1_000_000);
    ShadowSystemClock.advanceBy(Duration.ofMillis(2_000));
    meter.onTransferEnd(DATA_SOURCE, DATA_SPEC, true);

    assertEquals(MEASURED_BITRATE, meter.getBitrateEstimate());
  }

  @Test
  public void metersHaveIndependentEstimates() {
    final DefaultBandwidthMeter first = measuredWifiMeter();
    final DefaultBandwidthMeter second = newMeter();

    apply(second, HlsBandwidthMeter.MODE_ETHERNET);

    assertEquals(MEASURED_BITRATE, first.getBitrateEstimate());
    assertEquals(ETHERNET_ESTIMATE, second.getBitrateEstimate());
  }

  private static void assertMapping(final int mode, final int expected) {
    assertEquals(expected, HlsBandwidthMeter.toMedia3NetworkType(mode));
  }

  private static DefaultBandwidthMeter newMeter() {
    return new DefaultBandwidthMeter.Builder(null)
        .setInitialBitrateEstimate(C.NETWORK_TYPE_WIFI, WIFI_ESTIMATE)
        .setInitialBitrateEstimate(C.NETWORK_TYPE_ETHERNET, ETHERNET_ESTIMATE)
        .setInitialBitrateEstimate(C.NETWORK_TYPE_UNKNOWN, CELLULAR_ESTIMATE)
        .build();
  }

  private static DefaultBandwidthMeter measuredWifiMeter() {
    final DefaultBandwidthMeter meter = newMeter();
    apply(meter, HlsBandwidthMeter.MODE_WIFI);
    measure(meter, 1_000_000, 2_000);
    return meter;
  }

  private static void apply(final DefaultBandwidthMeter meter, final int mode) {
    HlsBandwidthMeter.applyNetworkMode(meter, mode);
  }

  private static void measure(
      final DefaultBandwidthMeter meter, final int bytes, final int elapsedMs) {
    meter.onTransferStart(DATA_SOURCE, DATA_SPEC, true);
    meter.onBytesTransferred(DATA_SOURCE, DATA_SPEC, true, bytes);
    ShadowSystemClock.advanceBy(Duration.ofMillis(elapsedMs));
    meter.onTransferEnd(DATA_SOURCE, DATA_SPEC, true);
  }
}
