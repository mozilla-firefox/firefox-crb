/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.gecko;

import static org.junit.Assert.assertFalse;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkInfo;
import java.lang.reflect.Method;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mozilla.gecko.util.NetworkUtils;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.shadow.api.Shadow;
import org.robolectric.shadows.ShadowConnectivityManager;
import org.robolectric.shadows.ShadowNetworkInfo;
import org.robolectric.util.ReflectionHelpers;

@RunWith(RobolectricTestRunner.class)
public class GeckoNetworkManagerTest {
  private Context mContext;
  private ConnectivityManager mConnectivityManager;
  private ShadowConnectivityManager mShadowConnectivityManager;
  private GeckoNetworkManager mManager;

  @Before
  public void setUp() {
    mContext = RuntimeEnvironment.getApplication();
    mConnectivityManager =
        (ConnectivityManager) mContext.getSystemService(Context.CONNECTIVITY_SERVICE);
    mShadowConnectivityManager = Shadow.extract(mConnectivityManager);
    mManager = spy(GeckoNetworkManager.getInstance());
    for (final String field :
        new String[] {"sIsPrivateDnsActive", "sPrivateDnsStateQueried", "sPrivateDnsStateKnown"}) {
      ReflectionHelpers.setStaticField(GeckoNetworkManager.class, field, false);
    }
    setNetwork(ConnectivityManager.TYPE_WIFI, true);
  }

  @After
  public void tearDown() {
    mManager.stop();
    GeckoNetworkManager.destroy();
  }

  private void setNetwork(final int type, final boolean connected) {
    mShadowConnectivityManager.setActiveNetworkInfo(
        ShadowNetworkInfo.newInstance(
            connected
                ? NetworkInfo.DetailedState.CONNECTED
                : NetworkInfo.DetailedState.DISCONNECTED,
            type,
            0,
            true,
            connected));
  }

  private void receiveConnectivityUpdate() {
    mManager.onReceive(mContext, new Intent(ConnectivityManager.CONNECTIVITY_ACTION));
  }

  @Test
  public void initialStatusIsNotReportedAsChange() {
    mManager.onLinkStatusQueried(mContext, NetworkUtils.isConnected(mConnectivityManager));
    mManager.start(mContext);
    receiveConnectivityUpdate();

    verify(mManager, never()).notifyStatusChanged(anyString());
  }

  @Test
  public void initialStatusIsNotReportedAsChangeWhenGeckoHasNotQueriedIt() {
    mManager.start(mContext);
    receiveConnectivityUpdate();
    mManager.onLinkStatusQueried(mContext, NetworkUtils.isConnected(mConnectivityManager));

    verify(mManager, never()).notifyStatusChanged(anyString());
  }

  @Test
  public void statusGeckoWasGivenIsTheBaseline() {
    mManager.onLinkStatusQueried(mContext, false);
    mManager.start(mContext);
    receiveConnectivityUpdate();

    verify(mManager).notifyStatusChanged("up");
  }

  @Test
  public void statusChangeIsReported() {
    mManager.onLinkStatusQueried(mContext, NetworkUtils.isConnected(mConnectivityManager));
    mManager.start(mContext);
    receiveConnectivityUpdate();

    setNetwork(ConnectivityManager.TYPE_WIFI, false);
    receiveConnectivityUpdate();
    verify(mManager).notifyStatusChanged("down");

    setNetwork(ConnectivityManager.TYPE_WIFI, true);
    receiveConnectivityUpdate();
    verify(mManager).notifyStatusChanged("up");
  }

  @Test
  public void statusChangeBetweenQueryAndStartIsReported() {
    setNetwork(ConnectivityManager.TYPE_WIFI, false);
    mManager.onLinkStatusQueried(mContext, NetworkUtils.isConnected(mConnectivityManager));

    setNetwork(ConnectivityManager.TYPE_WIFI, true);
    mManager.start(mContext);
    receiveConnectivityUpdate();

    verify(mManager).notifyStatusChanged("up");
  }

  @Test
  public void connectionTypeChangeBetweenQueryAndStartIsReported() {
    mManager.onLinkStatusQueried(mContext, NetworkUtils.isConnected(mConnectivityManager));

    setNetwork(ConnectivityManager.TYPE_MOBILE, true);
    mManager.start(mContext);
    receiveConnectivityUpdate();

    verify(mManager).notifyStatusChanged("changed");
  }

  private ConnectivityManager.NetworkCallback startAndGetNetworkCallback() {
    mManager.start(mContext);
    return mShadowConnectivityManager.getNetworkCallbacks().iterator().next();
  }

  private static LinkProperties linkProperties(final boolean privateDnsActive) {
    final LinkProperties linkProperties = mock(LinkProperties.class);
    when(linkProperties.isPrivateDnsActive()).thenReturn(privateDnsActive);
    return linkProperties;
  }

  private static boolean isPrivateDnsActive() throws Exception {
    final Method method = GeckoNetworkManager.class.getDeclaredMethod("isPrivateDnsActive");
    method.setAccessible(true);
    return (boolean) method.invoke(null);
  }

  @Test
  public void initialPrivateDnsStateIsNotReportedAsChange() throws Exception {
    final ConnectivityManager.NetworkCallback callback = startAndGetNetworkCallback();
    final Network network = mock(Network.class);

    callback.onLinkPropertiesChanged(network, linkProperties(true));
    verify(mManager, never()).notifyStatusChanged(anyString());

    // Gecko has not read the state, but this is a change of a known state.
    callback.onLinkPropertiesChanged(network, linkProperties(false));
    verify(mManager).notifyStatusChanged("changed");
    assertFalse(isPrivateDnsActive());
  }

  @Test
  public void initialPrivateDnsStateIsReportedWhenGeckoReadTheDefault() throws Exception {
    final ConnectivityManager.NetworkCallback callback = startAndGetNetworkCallback();

    assertFalse(isPrivateDnsActive());
    callback.onLinkPropertiesChanged(mock(Network.class), linkProperties(true));

    verify(mManager).notifyStatusChanged("changed");
  }
}
