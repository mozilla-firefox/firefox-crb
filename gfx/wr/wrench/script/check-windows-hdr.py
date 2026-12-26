#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Check Windows FP16 scRGB readbacks of the two-band HDR10 test page."""

import argparse
import math
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

WHITE = re.compile(
    r"ScRGB SDR white: monitor=\S+ nits=(\S+) from_display_config=([01])"
    r"( source=test_override)?"
)
SAMPLE = re.compile(
    r"PrePresent FP16 scRGB swap_chain=(\S+) present=(\d+) sample=(\S+)"
    r" xy=\d+,\d+ rgba=\(([^)]*)\)"
)
GPU = re.compile(r"\[GPU \d+:")
VIDEO = {"video-left": 1.0, "video-right": 5.0}
SAMPLE_NAMES = {*VIDEO, "css-white", "video-right-plus-white"}

# PQ encoding of the test video and FP16 conversion both quantize the result.
RGB_TOLERANCE = 0.04
WHITE_TOLERANCE = 0.02


@dataclass
class Capture:
    nits: float
    transition: bool
    frames: dict = field(default_factory=dict)


def read_captures(path):
    captures = []
    current = None
    saw_blit = False
    processes = set()
    with path.open(encoding="utf-8-sig") as log:
        for line in log:
            if not (gpu := GPU.search(line)):
                continue
            if white := WHITE.search(line):
                processes.add(gpu[0])
                nits = float(white[1])
                if not (white[2] == "1" or white[3]) or not (
                    math.isfinite(nits) and nits > 0
                ):
                    raise ValueError(f"{path}: no valid SDR white from Windows or override")
                if current is None or nits != current.nits:
                    current = Capture(nits, transition=bool(captures))
                    captures.append(current)
            elif "HDR10 P010 path=Blit" in line:
                saw_blit = True
            elif current and saw_blit and (sample := SAMPLE.search(line)):
                chain, present, name, rgba = sample.groups()
                values = tuple(map(float, rgba.split(",")))
                if len(values) != 4 or not all(map(math.isfinite, values)):
                    raise ValueError(f"{path}: invalid RGBA in present {present}")
                current.frames.setdefault((chain, present), {})[name] = values
    if len(processes) > 1:
        raise ValueError(f"{path}: use one GPU process log per file")
    if not saw_blit:
        raise ValueError(f"{path}: no HDR10 P010 Blit")
    return captures


def check_capture(capture, check_linear_blend):
    frames = [
        (present, samples)
        for present, samples in capture.frames.items()
        if SAMPLE_NAMES <= samples.keys()
    ]
    # The first readback after a change can still be the old rendered frame.
    if capture.transition:
        frames = frames[1:]
    if len(frames) < 2:
        raise ValueError(f"{capture.nits:g} nit: need two complete playback readbacks")

    expected = {**VIDEO, "css-white": capture.nits / 80.0}
    for present, samples in frames:
        for name, value in expected.items():
            *rgb, alpha = samples[name]
            tolerance = WHITE_TOLERANCE if name == "css-white" else RGB_TOLERANCE
            if any(abs(channel - value) > tolerance for channel in rgb) or (
                abs(alpha - 1.0) > WHITE_TOLERANCE
            ):
                raise ValueError(
                    f"{capture.nits:g} nit, swap chain {present[0]}, present "
                    f"{present[1]}: {name} RGBA={samples[name]}, expected "
                    f"RGB={value:g} ± {tolerance:g} and alpha=1"
                )
        if check_linear_blend:
            overlap = samples["video-right-plus-white"]
            linear_mix = [
                (video + white) * 0.5
                for video, white in zip(
                    samples["video-right"][:3], samples["css-white"][:3]
                )
            ]
            if any(
                abs(actual - expected_channel) > WHITE_TOLERANCE
                for actual, expected_channel in zip(overlap[:3], linear_mix)
            ) or abs(overlap[3] - 1.0) > WHITE_TOLERANCE:
                raise ValueError(
                    f"{capture.nits:g} nit, swap chain {present[0]}, present "
                    f"{present[1]}: 50% SDR white over video RGBA={overlap}, "
                    f"expected RGB={linear_mix} ± {WHITE_TOLERANCE:g} and alpha=1"
                )
    print(f"{capture.nits:g} nit: {len(frames)} valid FP16 readbacks")
    return [samples for _, samples in frames]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("low_or_combined_log", type=Path)
    parser.add_argument(
        "high_log", type=Path, nargs="?", help="omit for one log with both levels"
    )
    parser.add_argument(
        "--check-linear-blend",
        action="store_true",
        help="also check the 50% SDR white over the 400-nit band",
    )
    args = parser.parse_args()

    try:
        captures = read_captures(args.low_or_combined_log)
        if args.high_log:
            high_captures = read_captures(args.high_log)
            if not captures or not high_captures:
                raise ValueError("both logs must report an SDR reference white")
            captures = [captures[-1], high_captures[-1]]
        if len(captures) != 2 or captures[0].nits >= captures[1].nits:
            raise ValueError("expected two distinct SDR white levels in low-to-high order")
        low, high = (check_capture(capture, args.check_linear_blend) for capture in captures)
        for name in VIDEO:
            for channel in range(3):
                low_values = [frame[name][channel] for frame in low]
                high_values = [frame[name][channel] for frame in high]
                delta = max(
                    max(low_values) - min(high_values),
                    max(high_values) - min(low_values),
                )
                if delta > RGB_TOLERANCE:
                    raise ValueError(f"{name}: PQ luminance changed by {delta * 80:.2f} nit")
    except (OSError, ValueError) as error:
        print(f"FAIL: {error}", file=sys.stderr)
        return 1

    message = "PASS: SDR white tracked the reference and PQ luminance stayed stable"
    if args.check_linear_blend:
        message += "; the overlap matched linear source-over"
    print(message)
    return 0


if __name__ == "__main__":
    sys.exit(main())
