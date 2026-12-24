/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/// This shader renders YUV images in a color target.

#define WR_HIGH_PRECISION_COLOR_SAMPLERS
#include ps_quad,yuv

varying highp vec2 vUv_Y;
flat varying highp vec4 vUvBounds_Y;

varying highp vec2 vUv_U;
flat varying highp vec4 vUvBounds_U;

varying highp vec2 vUv_V;
flat varying highp vec4 vUvBounds_V;

flat varying YUV_PRECISION vec3 vYcbcrBias;
flat varying YUV_PRECISION mat3 vRgbFromDebiasedYcbcr;

// YUV format. Packed in to vector to work around bug 1630356.
flat varying mediump ivec2 vFormat;

#ifdef SWGL_DRAW_SPAN
flat varying mediump int vRescaleFactor;
#endif

#ifdef WR_VERTEX_SHADER

struct YuvQuadData {
    RectWithEndpoint uv_rect_u;
    RectWithEndpoint uv_rect_v;
    YUV_PRECISION vec3 ycbcr_bias;
    YUV_PRECISION mat3 rgb_from_debiased_ycbcr;
    int format;
    int rescale_factor;
    int is_hdr10;
};

// See YuvPattern::build in src/pattern/yuv.rs.
//
// The YUV-to-RGB conversion parameters are computed on the CPU and fetched here.
YuvQuadData fetch_yuv_quad_data(int address) {
    vec4 d[3] = fetch_from_gpu_buffer_3f(address);
    vec4 e[3] = fetch_from_gpu_buffer_3f(address + 3);

    YuvQuadData yuv;
    yuv.uv_rect_u = RectWithEndpoint(d[0].xy, d[0].zw);
    yuv.uv_rect_v = RectWithEndpoint(d[1].xy, d[1].zw);
    yuv.ycbcr_bias = d[2].xyz;
    yuv.format = int(d[2].w);
    yuv.rgb_from_debiased_ycbcr = mat3(e[0].xyz, e[1].xyz, e[2].xyz);
    yuv.rescale_factor = int(e[0].w);
    yuv.is_hdr10 = int(e[1].w);

    return yuv;
}

void pattern_vertex(PrimitiveInfo info) {
    YuvQuadData yuv = fetch_yuv_quad_data(info.pattern_input.x);

#ifdef SWGL_DRAW_SPAN
    vRescaleFactor = yuv.rescale_factor;
#endif

    vYcbcrBias = yuv.ycbcr_bias;
    vRgbFromDebiasedYcbcr = yuv.rgb_from_debiased_ycbcr;

    vFormat = ivec2(yuv.format, yuv.is_hdr10);

    // Normalized position within the primitive rect.
    RectWithEndpoint rect = info.pattern_rect;
    vec2 f = (info.local_pos - rect.p0) / rect_size(rect);

    // The Y plane uv rect travels through the standard quad primitive block (as
    // the segment uv rect); the U and V plane uv rects come from the pattern's
    // own gpu block.
    RectWithEndpoint uv_rect_y = info.segment.uv_rect;

    // The additional test for 99 works around a gen6 shader compiler bug: 1708937
    if (vFormat.x == YUV_FORMAT_PLANAR || vFormat.x == 99) {
        write_uv_rect(uv_rect_y.p0, uv_rect_y.p1, f, TEX_SIZE_YUV(sColor0), vUv_Y, vUvBounds_Y);
        write_uv_rect(yuv.uv_rect_u.p0, yuv.uv_rect_u.p1, f, TEX_SIZE_YUV(sColor1), vUv_U, vUvBounds_U);
        write_uv_rect(yuv.uv_rect_v.p0, yuv.uv_rect_v.p1, f, TEX_SIZE_YUV(sColor2), vUv_V, vUvBounds_V);
    } else if (yuv_format_is_biplanar(vFormat.x)) {
        write_uv_rect(uv_rect_y.p0, uv_rect_y.p1, f, TEX_SIZE_YUV(sColor0), vUv_Y, vUvBounds_Y);
        write_uv_rect(yuv.uv_rect_u.p0, yuv.uv_rect_u.p1, f, TEX_SIZE_YUV(sColor1), vUv_U, vUvBounds_U);
    } else if (vFormat.x == YUV_FORMAT_INTERLEAVED) {
        write_uv_rect(uv_rect_y.p0, uv_rect_y.p1, f, TEX_SIZE_YUV(sColor0), vUv_Y, vUvBounds_Y);
    }
}

#endif

#ifdef WR_FRAGMENT_SHADER

// Decode ST 2084 absolute luminance and convert linear Rec.2020 to linear
// Rec.709. The working space uses an 80-nit reference white, so the final
// extended sRGB -> scRGB resolve preserves the original luminance.
highp vec3 hdr10_to_extended_srgb(highp vec3 pq) {
    const highp float m1 = 2610.0 / 16384.0;
    const highp float m2 = 2523.0 / 32.0;
    const highp float c1 = 3424.0 / 4096.0;
    const highp float c2 = 2413.0 / 128.0;
    const highp float c3 = 2392.0 / 128.0;
    highp vec3 p = pow(clamp(pq, 0.0, 1.0), vec3(1.0 / m2));
    highp vec3 rec2020 = pow(max(p - c1, vec3(0.0)) / (c2 - c3 * p), vec3(1.0 / m1));
    const highp mat3 rec2020_to_rec709 = mat3(
         1.660491, -0.124550, -0.018151,
        -0.587641,  1.132900, -0.100579,
        -0.072850, -0.008349,  1.118730
    );
    highp vec3 linear = rec2020_to_rec709 * rec2020 * (10000.0 / 80.0);
    highp vec3 value = abs(linear);
    highp vec3 encoded = mix(value * 12.92,
        1.055 * pow(value, vec3(1.0 / 2.4)) - 0.055,
        step(vec3(0.0031308), value));
    return sign(linear) * encoded;
}

vec4 pattern_fragment(vec4 color) {
    vec4 yuv_color = sample_yuv(
        vFormat.x,
        vYcbcrBias,
        vRgbFromDebiasedYcbcr,
        vUv_Y,
        vUv_U,
        vUv_V,
        vUvBounds_Y,
        vUvBounds_U,
        vUvBounds_V
    );

    if (vFormat.y != 0) {
        yuv_color.rgb = hdr10_to_extended_srgb(yuv_color.rgb);
    }
    return color * yuv_color;
}

#if defined(SWGL_DRAW_SPAN)
void swgl_drawSpanRGBA8() {
    if (vFormat.x == YUV_FORMAT_PLANAR) {
        swgl_commitTextureLinearYUV(sColor0, vUv_Y, vUvBounds_Y,
                                    sColor1, vUv_U, vUvBounds_U,
                                    sColor2, vUv_V, vUvBounds_V,
                                    vYcbcrBias,
                                    vRgbFromDebiasedYcbcr,
                                    vRescaleFactor);
    } else if (yuv_format_is_biplanar(vFormat.x)) {
        swgl_commitTextureLinearYUV(sColor0, vUv_Y, vUvBounds_Y,
                                    sColor1, vUv_U, vUvBounds_U,
                                    vYcbcrBias,
                                    vRgbFromDebiasedYcbcr,
                                    vRescaleFactor);
    } else if (vFormat.x == YUV_FORMAT_INTERLEAVED) {
        swgl_commitTextureLinearYUV(sColor0, vUv_Y, vUvBounds_Y,
                                    vYcbcrBias,
                                    vRgbFromDebiasedYcbcr,
                                    vRescaleFactor);
    }
}
#endif

#endif
