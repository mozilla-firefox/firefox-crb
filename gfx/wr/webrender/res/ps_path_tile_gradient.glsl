/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/// Fills a path tile with a gradient, directly in a picture task.

#include path_tile_prim,gradient_pattern

#ifdef WR_FRAGMENT_SHADER
#ifdef SWGL_DRAW_SPAN
void swgl_drawSpanRGBA8() {
    // Only tiles without edges have a uniform coverage.
    if (vTileData.x != vTileData.y) {
        return;
    }

    int backdrop = vTileData.z;
    int fill_rule = vTileData.w;
    bool filled = (fill_rule & PATH_FILL_RULE_NONZERO) != 0
        ? backdrop != 0
        : (backdrop & 1) != 0;
    if ((fill_rule & PATH_FILL_INVERTED) != 0) {
        filled = !filled;
    }
    if (!filled) {
        swgl_skipSpanRGBA8();
        return;
    }

    // The span commits ignore the base color, so it must be opaque white.
    if (vColor != vec4(1.0)) {
        return;
    }

    int kind = v_gradient_header.x;
    if (kind != GRADIENT_KIND_LINEAR && kind != GRADIENT_KIND_RADIAL) {
        return;
    }

    vec4 clip_rect = SWGL_NO_CLIP_RECT;
    int stop_count = v_gradient_header.y;
    int colors_address = v_gradient_header.w;
    int colors_addr = swgl_validateGradientFromStops(sGpuBufferF, get_gpu_buffer_uv(colors_address),
                                                     stop_count);
    if (colors_addr < 0) {
        // See ps_quad_gradient.
        swgl_commitSolidRGBA8(vec4(1.0, 0.0, 1.0, 1.0), clip_rect);
        return;
    }

    int offsets_addr = colors_addr + stop_count * 4;
    vec2 pos = v_interpolated_data.xy;
    bool repeat = v_gradient_header.z != 0.0;
    bool premultiply = v_alpha_mode != 0.0;

    if (kind == GRADIENT_KIND_LINEAR) {
        vec2 scale_dir = v_flat_data.xy;
        float start_offset = v_flat_data.z;

#ifdef WR_FEATURE_DITHERING
        swgl_commitDitheredLinearGradientFromStopsRGBA8(sGpuBufferF, offsets_addr, colors_addr,
            stop_count, repeat, pos, scale_dir, start_offset, gl_FragCoord, premultiply, clip_rect);
#else
        swgl_commitLinearGradientFromStopsRGBA8(sGpuBufferF, offsets_addr, colors_addr,
            stop_count, repeat, pos, scale_dir, start_offset, premultiply, clip_rect);
#endif
    } else {
        float start_radius = v_flat_data.x;

#ifdef WR_FEATURE_DITHERING
        swgl_commitDitheredRadialGradientFromStopsRGBA8(sGpuBufferF, offsets_addr, colors_addr,
            stop_count, repeat, pos, start_radius, premultiply, clip_rect);
#else
        swgl_commitRadialGradientFromStopsRGBA8(sGpuBufferF, offsets_addr, colors_addr,
            stop_count, repeat, pos, start_radius, premultiply, clip_rect);
#endif
    }
}
#endif
#endif
