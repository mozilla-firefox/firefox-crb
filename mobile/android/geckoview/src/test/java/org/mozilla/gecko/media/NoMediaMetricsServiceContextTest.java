/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.gecko.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertThrows;

import android.app.UiModeManager;
import android.content.Context;
import android.content.ContextWrapper;
import android.hardware.display.DisplayManager;
import android.media.AudioManager;
import android.media.metrics.MediaMetricsManager;
import android.net.wifi.WifiManager;
import android.os.PowerManager;
import android.view.WindowManager;
import android.view.accessibility.CaptioningManager;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
// Exercise the minimum supported API and both sides of the media metrics API boundary.
@Config(sdk = {26, 30, 31})
public class NoMediaMetricsServiceContextTest {
  @Test
  public void preservesWrappedApplicationContext() {
    final Context context = new NoMediaMetricsServiceContext(RuntimeEnvironment.getApplication());

    assertSame(context, context.getApplicationContext());
    assertSame(context, context.getApplicationContext().getApplicationContext());
  }

  @Test
  @Config(sdk = 31)
  public void hidesMediaMetricsServiceWithoutQueryingBaseContext() {
    // Check that string, typed, and normalized lookups cannot reach Android's metrics service.
    final int[] lookups = {0};
    final Context base =
        new ContextWrapper(RuntimeEnvironment.getApplication()) {
          @Override
          public Object getSystemService(final String name) {
            if (MEDIA_METRICS_SERVICE.equals(name)) {
              lookups[0]++;
              return new Object();
            }
            return super.getSystemService(name);
          }
        };
    final Context context = new NoMediaMetricsServiceContext(base);

    assertNull(context.getSystemService(Context.MEDIA_METRICS_SERVICE));
    assertNull(context.getSystemService(MediaMetricsManager.class));
    assertNull(context.getApplicationContext().getSystemService(Context.MEDIA_METRICS_SERVICE));
    assertEquals(0, lookups[0]);
  }

  @Test
  public void delegatesServicesUsedByExoPlayer() {
    final Context base = RuntimeEnvironment.getApplication();
    final Context context = new NoMediaMetricsServiceContext(base);

    assertServiceDelegated(base, context, Context.AUDIO_SERVICE, AudioManager.class);
    assertServiceDelegated(base, context, Context.CAPTIONING_SERVICE, CaptioningManager.class);
    assertServiceDelegated(base, context, Context.UI_MODE_SERVICE, UiModeManager.class);
    assertServiceDelegated(base, context, Context.DISPLAY_SERVICE, DisplayManager.class);
    assertServiceDelegated(base, context, Context.WINDOW_SERVICE, WindowManager.class);
    assertServiceDelegated(base, context, Context.POWER_SERVICE, PowerManager.class);
    assertServiceDelegated(base, context, Context.WIFI_SERVICE, WifiManager.class);
  }

  @Test
  public void delegatesResourcesAndPackageName() {
    final Context base = RuntimeEnvironment.getApplication();
    final Context context = new NoMediaMetricsServiceContext(base);

    assertSame(base.getResources(), context.getResources());
    assertEquals(base.getPackageName(), context.getPackageName());
  }

  @Test
  @Config(sdk = 30)
  public void delegatesMetricsServiceNameBeforeApi31() {
    final Object service = new Object();
    final Context base =
        new ContextWrapper(RuntimeEnvironment.getApplication()) {
          @Override
          public Object getSystemService(final String name) {
            return MEDIA_METRICS_SERVICE.equals(name) ? service : super.getSystemService(name);
          }
        };

    assertSame(
        service,
        new NoMediaMetricsServiceContext(base).getSystemService(Context.MEDIA_METRICS_SERVICE));
  }

  @Test
  public void preservesUnavailableService() {
    final Context context = new NoMediaMetricsServiceContext(RuntimeEnvironment.getApplication());

    assertNull(context.getSystemService("unavailable-service"));
  }

  @Test
  public void propagatesOtherServiceErrors() {
    final SecurityException error = new SecurityException("Service access denied");
    final Context base =
        new ContextWrapper(RuntimeEnvironment.getApplication()) {
          @Override
          public Object getSystemService(final String name) {
            throw error;
          }
        };
    final Context context = new NoMediaMetricsServiceContext(base);

    assertSame(
        error,
        assertThrows(SecurityException.class, () -> context.getSystemService(AudioManager.class)));
  }

  private static void assertServiceDelegated(
      final Context base, final Context context, final String name, final Class<?> serviceClass) {
    final Object service = base.getSystemService(name);

    assertNotNull(name, service);
    assertSame(service, context.getSystemService(name));
    assertSame(service, context.getSystemService(serviceClass));
    assertSame(service, context.getApplicationContext().getSystemService(name));
  }
}
