/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

#ifndef DOM_MEDIA_WEBRTC_LIBWEBRTCOVERRIDES_MEDIA_BASE_MEDIA_CHANNEL_H_
#define DOM_MEDIA_WEBRTC_LIBWEBRTCOVERRIDES_MEDIA_BASE_MEDIA_CHANNEL_H_

// Shim so that third_party/libwebrtc/video/video_stream_encoder.cc and
// third_party/libwebrtc/audio/audio_send_stream.cc build without libwebrtc's
// media/base/media_channel.h. The only code they need from it,
// InvokeSetParametersCallback, is in api/rtp_sender_setparameters_callback.h
// from our overrides, which they get from its include of
// "api/rtp_sender_setparameters_callback.h".

#endif  // DOM_MEDIA_WEBRTC_LIBWEBRTCOVERRIDES_MEDIA_BASE_MEDIA_CHANNEL_H_
