/* Any copyright is dedicated to the Public Domain.
http://creativecommons.org/publicdomain/zero/1.0/ */

package org.mozilla.gecko.media;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mozilla.geckoview.GeckoResult;
import org.mozilla.geckoview.WebRequest;
import org.mozilla.geckoview.WebResponse;
import org.robolectric.RobolectricTestRunner;

/**
 * Lifecycle tests for {@link GeckoHlsPlayer}.
 *
 * <p>These pin the invariant that no HLS callback may enter JNI once {@code release()} has begun,
 * because the native handle wrapper behind those callbacks is deleted right after {@code release()}
 * returns.
 *
 * <p>Robolectric runs Loopers in PAUSED mode, so the initialization runnable that {@code init()}
 * posts to the player thread never executes here. That is what keeps these tests free of a real
 * ExoPlayer instance.
 */
@RunWith(RobolectricTestRunner.class)
public class GeckoHlsPlayerLifecycleTest {
  private static final String MANIFEST_URI = "https://example.invalid/stream.m3u8";
  private static final String SEGMENT_URI = "https://example.invalid/segment0.ts";
  private static final long TIMEOUT_MS = 5000;
  private static final long NEGATIVE_WAIT_MS = 250;

  private static class RecordingResourceCallbacks implements BaseHlsPlayer.ResourceCallbacks {
    final AtomicBoolean dataArrived = new AtomicBoolean(false);
    final AtomicBoolean errored = new AtomicBoolean(false);
    final AtomicBoolean openChannelCalled = new AtomicBoolean(false);

    @Override
    public void onDataArrived() {
      dataArrived.set(true);
    }

    @Override
    public void onError(final int errorCode) {
      errored.set(true);
    }

    @Override
    public GeckoResult<WebResponse> onOpenChannel(final WebRequest request) {
      openChannelCalled.set(true);
      return GeckoResult.fromValue(null);
    }
  }

  private static class RecordingDemuxerCallbacks implements BaseHlsPlayer.DemuxerCallbacks {
    final AtomicBoolean initialized = new AtomicBoolean(false);
    final AtomicBoolean errored = new AtomicBoolean(false);

    @Override
    public void onInitialized(final boolean hasAudio, final boolean hasVideo) {
      initialized.set(true);
    }

    @Override
    public void onError(final int errorCode) {
      errored.set(true);
    }
  }

  // Holding the monitor across init() and release() keeps the runnable posted by init() from
  // installing callbacks, so release() completes without an ExoPlayer instance ever existing.
  private static GeckoHlsPlayer releasedPlayer(
      final BaseHlsPlayer.ResourceCallbacks resourceCallbacks,
      final BaseHlsPlayer.DemuxerCallbacks demuxerCallbacks) {
    final GeckoHlsPlayer player = new GeckoHlsPlayer();
    synchronized (player) {
      player.init(MANIFEST_URI, resourceCallbacks);
      if (demuxerCallbacks != null) {
        player.addDemuxerWrapperCallbackListener(demuxerCallbacks);
      }
      player.release();
    }
    return player;
  }

  private static Object fieldValue(final GeckoHlsPlayer player, final String name)
      throws ReflectiveOperationException {
    final Field field = GeckoHlsPlayer.class.getDeclaredField(name);
    field.setAccessible(true);
    return field.get(player);
  }

  private static void assertSynchronized(final String name, final Class<?>... parameterTypes)
      throws NoSuchMethodException {
    final Method method = GeckoHlsPlayer.class.getDeclaredMethod(name, parameterTypes);
    assertTrue(
        name + "() must stay synchronized so callbacks cannot enter JNI outside the player monitor",
        Modifier.isSynchronized(method.getModifiers()));
  }

  @Test
  public void openChannelIsRejectedAfterRelease() throws Throwable {
    final RecordingResourceCallbacks callbacks = new RecordingResourceCallbacks();
    final GeckoHlsPlayer player = releasedPlayer(callbacks, null);

    final GeckoResult<WebResponse> result = player.openChannel(new WebRequest(SEGMENT_URI));
    assertNotNull("openChannel() must return a result rather than throwing", result);
    try {
      result.poll(TIMEOUT_MS);
      fail("openChannel() must reject once release has begun");
    } catch (final IllegalStateException e) {
      // Expected: the revoked callback must not be dereferenced.
    }
    assertFalse(
        "the revoked resource callback must not be reached", callbacks.openChannelCalled.get());
  }

  @Test
  public void releaseRevokesBothCallbackSetsBeforeItReturns() throws Exception {
    final RecordingResourceCallbacks resourceCallbacks = new RecordingResourceCallbacks();
    final RecordingDemuxerCallbacks demuxerCallbacks = new RecordingDemuxerCallbacks();
    final GeckoHlsPlayer player = releasedPlayer(resourceCallbacks, demuxerCallbacks);

    assertTrue((Boolean) fieldValue(player, "mReleaseStarted"));
    assertNull(
        "release() must revoke the resource callback synchronously",
        fieldValue(player, "mResourceCallbacks"));
    assertNull(
        "release() must revoke the demuxer callback synchronously",
        fieldValue(player, "mDemuxerCallbacks"));
    assertFalse(demuxerCallbacks.initialized.get());
    assertFalse(demuxerCallbacks.errored.get());
    assertFalse(resourceCallbacks.dataArrived.get());
    assertFalse(resourceCallbacks.errored.get());
  }

  @Test
  public void initRunnableCannotReinstallCallbacksAfterRelease() throws Throwable {
    final RecordingResourceCallbacks callbacks = new RecordingResourceCallbacks();
    final GeckoHlsPlayer player = releasedPlayer(callbacks, null);

    // The runnable init() posted is still queued on the player thread. Draining it must not
    // resurrect the callback that release() revoked.
    final Object handler = fieldValue(player, "mMainHandler");
    assertNotNull(handler);
    Thread.sleep(NEGATIVE_WAIT_MS);

    assertNull(fieldValue(player, "mResourceCallbacks"));
    try {
      player.openChannel(new WebRequest(SEGMENT_URI)).poll(TIMEOUT_MS);
      fail("openChannel() must keep rejecting after the queued init runnable drains");
    } catch (final IllegalStateException e) {
      // Expected.
    }
  }

  @Test
  public void releaseWaitsForAnInFlightCallback() throws Exception {
    final GeckoHlsPlayer player = new GeckoHlsPlayer();
    final CountDownLatch releaseReturned = new CountDownLatch(1);
    final Thread releaser =
        new Thread(
            () -> {
              player.release();
              releaseReturned.countDown();
            },
            "release-caller");

    // A callback in flight holds the player monitor for the duration of its JNI call. Holding it
    // here stands in for that: installing a real resource callback would require an ExoPlayer.
    synchronized (player) {
      player.init(MANIFEST_URI, new RecordingResourceCallbacks());
      releaser.start();
      assertFalse(
          "release() must not return while a callback holds the player monitor",
          releaseReturned.await(NEGATIVE_WAIT_MS, TimeUnit.MILLISECONDS));
    }

    assertTrue(
        "release() must proceed once the in-flight callback returns",
        releaseReturned.await(TIMEOUT_MS, TimeUnit.MILLISECONDS));
    releaser.join(TIMEOUT_MS);
  }

  @Test
  public void callbackEntryPointsStaySynchronized() throws Exception {
    assertSynchronized("openChannel", WebRequest.class);
    assertSynchronized("checkInitDone");
    assertSynchronized("init", String.class, BaseHlsPlayer.ResourceCallbacks.class);
    assertSynchronized("addDemuxerWrapperCallbackListener", BaseHlsPlayer.DemuxerCallbacks.class);
  }
}
