/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef DOM_MEDIA_SYNCTRACKSOURCEPROXY_H_
#define DOM_MEDIA_SYNCTRACKSOURCEPROXY_H_

#include "MediaStreamTrack.h"

namespace mozilla::dom {

/**
 * The MediaStreamTrack::SourceProxy of a main-thread MediaStreamTrack, which
 * reaches the real source synchronously. While the track is connected, the
 * proxy is the track's keep-alive sink of the real source, forwards between the
 * two, and owns the graph track that the MediaStreamTrack borrows.
 */
class SyncTrackSourceProxy final : public MediaStreamTrack::SourceProxy,
                                   public MediaStreamTrackSource::Sink {
 public:
  NS_DECL_CYCLE_COLLECTING_ISUPPORTS_FINAL
  NS_DECL_CYCLE_COLLECTION_CLASS(SyncTrackSourceProxy)

  /**
   * Creates the proxy of a track for aSource.
   */
  static already_AddRefed<SyncTrackSourceProxy> Create(
      MediaStreamTrackSource* aSource);

  // MediaStreamTrack::SourceProxy
  MediaStreamTrackSource* GetRealSource() const override { return mSource; }
  nsIPrincipal* GetPrincipal() const override;
  const nsString& Label() const override;
  const TrackingId& GetTrackingId() const override;
  const nsString& DeviceId() const override;
  const nsString& GroupId() const override;
  MediaSourceEnum GetMediaSource() const override;
  const PeerIdentity* GetPeerIdentity() const override;
  const RTCStatsTimestampMaker* GetTimestampMaker() const override;
  bool HasAlpha() const override;
  const MediaStreamTrackSourceSettings& Settings() const override;
  const MediaStreamTrackSourceCapabilities& Capabilities() const override;
  ProcessedMediaTrack* ConnectSource(MediaStreamTrack* aTrack) override;
  void DisconnectSource() override;
  void TrackEnabledChanged() override;
  RefPtr<MediaStreamTrack::SourceProxy> Clone() override;
  RefPtr<ApplyConstraintsPromise> ApplyConstraints(
      const MediaTrackConstraints& aConstraints,
      CallerType aCallerType) override;
  nsresult TakePhoto(MediaEnginePhotoCallback* aCallback) const override;

  // MediaStreamTrackSource::Sink, for the real source
  bool KeepsSourceAlive() const override { return true; }
  bool Enabled() const override;
  void PrincipalChanged() override;
  void MutedChanged(bool aNewState) override;
  void ConstraintsChanged(const MediaTrackConstraints& aConstraints) override;
  void OverrideEnded() override;

 private:
  explicit SyncTrackSourceProxy(MediaStreamTrackSource* aSource);
  ~SyncTrackSourceProxy();

  // Creates the graph track and port forwarding aInputTrack, in aGraph.
  void CreateGraphTrack(mozilla::MediaTrack* aInputTrack,
                        MediaTrackGraph* aGraph);

  // Destroys the graph track and port. The track borrowing the graph track must
  // have been disconnected, which is the case when it has ended.
  void DestroyGraphTrack();

  // Unregisters from the real source if connected. Idempotent.
  void DetachFromSource();

  // Set at creation. Cleared only when the cycle collector unlinks us, after
  // DetachFromSource().
  RefPtr<MediaStreamTrackSource> mSource;
  WeakPtr<MediaStreamTrack> mTrack;
  // The graph track that our track borrows, and the port feeding it. Null
  // before ConnectSource() for a new track, whose graph track it creates, and
  // if our track was ended from the start. Set by Clone() for a clone. Null
  // after DisconnectSource().
  RefPtr<ProcessedMediaTrack> mGraphTrack;
  RefPtr<MediaInputPort> mPort;
  // Whether we are registered with the real source as the sink of our track.
  bool mConnected = false;
};

}  // namespace mozilla::dom

#endif  // DOM_MEDIA_SYNCTRACKSOURCEPROXY_H_
