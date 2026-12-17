# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import argparse
import json
import re
import struct
import sys
import tarfile
import uuid
from pathlib import Path

import zstandard


def read_macho_uuid(stream, size, expected_type):
    header = stream.read(32)
    if len(header) != 32:
        raise ValueError("Truncated Mach-O header")
    magic, cpu, _, filetype, ncmds, command_size, _, _ = struct.unpack("<8I", header)
    if (magic, cpu, filetype) != (0xFEEDFACF, 0x0100000C, expected_type):
        raise ValueError("Expected an arm64 Mach-O member of the requested file type")
    if command_size > min(size - len(header), 4 * 1024 * 1024):
        raise ValueError("Invalid Mach-O load command size")
    commands = stream.read(command_size)
    if len(commands) != command_size:
        raise ValueError("Truncated Mach-O load commands")
    offset = 0
    ids = []
    for _ in range(ncmds):
        if len(commands) - offset < 8:
            raise ValueError("Truncated Mach-O load command")
        command, length = struct.unpack_from("<2I", commands, offset)
        if length < 8 or offset + length > len(commands):
            raise ValueError("Invalid Mach-O load command")
        if command == 0x1B and length == 24:
            ids.append(str(uuid.UUID(bytes=commands[offset + 8 : offset + 24])).upper())
        offset += length
    if len(ids) != 1:
        raise ValueError("Expected exactly one Mach-O UUID")
    return ids[0]


parser = argparse.ArgumentParser()
parser.add_argument("upload", type=Path)
args = parser.parse_args()

specs = [
    (
        "car_macosx_arm.tar.zst",
        {
            "browser": (r"chromium/Chromium\.app/Contents/MacOS/Chromium", 2),
            "framework": (
                r"chromium/Chromium\.app/Contents/Frameworks/Chromium Framework\.framework/"
                r"Versions/[^/]+/Chromium Framework",
                6,
            ),
        },
    ),
    (
        "car_macosx_arm_symbols.tar.zst",
        {
            "dsym": (
                r"chromium-symbols/Chromium Framework\.dSYM/Contents/Resources/DWARF/"
                r"Chromium Framework",
                10,
            ),
        },
    ),
]
members = {}
for filename, expected in specs:
    with (args.upload / filename).open(
        "rb"
    ) as compressed, zstandard.ZstdDecompressor().stream_reader(compressed) as decoded:
        with tarfile.open(fileobj=decoded, mode="r|") as archive:
            for member in archive:
                for label, (path, kind) in expected.items():
                    if not re.fullmatch(path, member.name.removeprefix("./")):
                        continue
                    if label in members or not member.isfile():
                        raise ValueError(
                            f"Expected one regular {label} file in {filename}"
                        )
                    if label == "browser" and (member.mode & 0o111) == 0:
                        raise ValueError(
                            "The Chromium entry has no executable mode bits"
                        )
                    with archive.extractfile(member) as stream:
                        members[label] = {
                            "path": member.name,
                            "bytes": member.size,
                            "uuid": read_macho_uuid(stream, member.size, kind),
                        }
        while decoded.read(1024 * 1024):
            pass
    if set(expected) - members.keys():
        raise ValueError(f"Missing required arm64 members in {filename}")

if members["framework"]["uuid"] != members["dsym"]["uuid"]:
    raise ValueError("The archived Framework and dSYM UUIDs differ")
json.dump({"archive_directory": str(args.upload), **members}, sys.stdout, indent=2)
print()
