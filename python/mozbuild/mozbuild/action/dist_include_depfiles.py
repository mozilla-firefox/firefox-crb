# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import argparse
import os
import re
import sys

from mozfile import json

STATE = "dist-include-mtimes.json"
PENDING = "dist-include-mtimes.pending.json"
NODIST_SUFFIX = ".nodist"
TOKEN = re.compile(r"(?:[^\s\\]+|\\.)+")
SINGLE_TOKEN = re.compile(r"[^\s\\]+(?:[ \t]+[\\/])?")


def snapshot(include_dir):
    state = {}
    pending = [include_dir]
    while pending:
        try:
            entries = list(os.scandir(pending.pop()))
        except FileNotFoundError:
            continue
        for entry in entries:
            if entry.is_dir():
                pending.append(entry.path)
                continue
            try:
                mtime = entry.stat().st_mtime_ns
            except FileNotFoundError:
                mtime = -1
            state[os.path.relpath(entry.path, include_dir)] = mtime
    return state


def write_atomically(path, write):
    tmp = f"{path}.tmp"
    with open(tmp, "w", encoding="utf-8", errors="surrogateescape", newline="\n") as fh:
        write(fh)
    os.replace(tmp, path)


def normalize(text):
    if os.name == "nt":
        return text.lower().replace("\\", "/")
    return text


def filter_line(line, key, prefix, continuation):
    body = line.rstrip("\r\n")
    ending = line[len(body) :] or "\n"
    continues = body.endswith("\\")
    if SINGLE_TOKEN.fullmatch(token := key.strip()) and token.startswith(prefix):
        if continuation:
            return "" if continues else ending
        return "" if token.endswith(":") else line
    spans = [m.span() for m in TOKEN.finditer(body)]
    in_targets = not continuation
    kept = []
    for start, end in spans:
        token = key[start:end]
        if in_targets:
            if token.endswith(":"):
                in_targets = False
                if len(spans) == 1 and token.startswith(prefix):
                    return ""
            kept.append(body[start:end])
        elif not token.startswith(prefix):
            kept.append(body[start:end])
    if not kept:
        return "" if continues else ending
    indent = body[: len(body) - len(body.lstrip())]
    backslash = " \\" if continues else ""
    return f"{indent}{' '.join(kept)}{backslash}{ending}"


def filter_depfile(text, include_dir):
    prefix = normalize(os.path.join(include_dir, ""))
    key = normalize(text)
    if len(key) != len(text) or prefix not in key:
        return text
    lines = text.splitlines(True)
    keys = lines if key is text else key.splitlines(True)
    out = list(lines)
    for i in [i for i, k in enumerate(keys) if prefix in k]:
        continuation = i > 0 and lines[i - 1].rstrip("\r\n").endswith("\\")
        out[i] = filter_line(lines[i], keys[i], prefix, continuation)
    return "".join(out)


def refresh_nodist_depfiles(directory, include_dir):
    try:
        entries = {e.name: e for e in os.scandir(os.path.join(directory, ".deps"))}
    except FileNotFoundError:
        return
    for name, entry in entries.items():
        if not name.endswith(".pp"):
            continue
        nodist = entries.get(f"{name}{NODIST_SUFFIX}")
        if nodist and nodist.stat().st_mtime_ns > entry.stat().st_mtime_ns:
            continue
        with open(entry.path, encoding="utf-8", errors="surrogateescape") as fh:
            filtered = filter_depfile(fh.read(), include_dir)
        write_atomically(f"{entry.path}{NODIST_SUFFIX}", lambda fh: fh.write(filtered))


def check(state_dir, include_dir, dirs_file):
    current = snapshot(include_dir)
    os.makedirs(state_dir, exist_ok=True)
    write_atomically(
        os.path.join(state_dir, PENDING), lambda fh: json.dump(current, fh)
    )
    try:
        with open(os.path.join(state_dir, STATE), encoding="utf-8") as fh:
            committed = json.load(fh)
    except FileNotFoundError:
        return False
    if current != committed:
        return False
    with open(dirs_file, encoding="utf-8") as fh:
        directories = fh.read().split()
    for directory in directories:
        refresh_nodist_depfiles(directory, include_dir)
    return True


def commit(state_dir):
    try:
        os.replace(os.path.join(state_dir, PENDING), os.path.join(state_dir, STATE))
    except FileNotFoundError:
        pass


def main(argv):
    parser = argparse.ArgumentParser(
        description="Track whether dist/include changed since the last complete "
        "compile tier, and keep depfiles without dist/include entries up to date."
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    check_parser = subparsers.add_parser(
        "check",
        help="Print 'unchanged' if dist/include matches the committed snapshot.",
    )
    check_parser.add_argument(
        "--state-dir", required=True, help="Directory holding the snapshots."
    )
    check_parser.add_argument(
        "--include-dir", required=True, help="Absolute path to dist/include."
    )
    check_parser.add_argument(
        "--dirs-file",
        required=True,
        help="File listing the directories whose depfiles to refresh.",
    )

    commit_parser = subparsers.add_parser(
        "commit",
        help="Record the snapshot taken by the last check as committed.",
    )
    commit_parser.add_argument(
        "--state-dir", required=True, help="Directory holding the snapshots."
    )

    args = parser.parse_args(argv)
    if args.command == "check":
        if check(args.state_dir, args.include_dir, args.dirs_file):
            print("unchanged")
    else:
        commit(args.state_dir)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
