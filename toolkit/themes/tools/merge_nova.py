# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Merge Nova design token overrides into their base token files.

  ./mach theme merge-nova-overrides <file or directory>...

Each file is a base `*.tokens.json` or its `*.nova.tokens.json`, and a
directory stands for the `*.tokens.json` files directly in it. Its
`*.nova.tokens.json` values and any inline `nova` values become the base
values, and the override file is deleted. An inline `nova` value is kept out
of the Figma import by an `ignoreFigma` key holding its comment, and a token
marked `override: true` without a Nova value is deleted. A reference to the
override file in browser/themes/addons/moz.build moves to the base file.

Unless --no-verify is passed, `./mach buildtokens` runs before and after the
merge, and the merge must be value-neutral with Nova on:

  - every token in the generated sheets (dist/ and each component
    `*.tokens.css`) must resolve to the same value in every environment that
    has browser.nova.enabled on, which `./mach theme resolve-token` models;
  - the build must leave the merged `*.tokens.json` alone, i.e. the Figma
    import agrees with the merged values.

The values only change where browser.nova.enabled is off, and the generated
files the build rewrites belong in the same commit. Lines starting with
`note:` mark merges whose shape needs a human look.
"""

import argparse
import importlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections import OrderedDict

HERE = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join("toolkit", "themes", "shared", "design-system", "dist")
SHEETS = ("tokens-shared.css", "tokens-platform.css", "tokens-brand.css")
ADDONS_MOZBUILD = os.path.join("browser", "themes", "addons", "moz.build")
NOVA_PREF = "browser.nova.enabled"

SURFACES = ("brand", "platform")
MAIN = ("default", "light", "dark")
A11Y = ("prefersContrast", "forcedColors")


class MergeError(Exception):
    pass


def norm(v):
    if isinstance(v, dict):
        return OrderedDict(v)
    return OrderedDict([("default", v)])


def has_main(v):
    return any(k in v for k in MAIN)


def has_surf(v):
    return any(k in v for k in SURFACES)


def ordered(keys_pref, d):
    out = OrderedDict()
    for k in keys_pref:
        if k in d and d[k] is not None:
            out[k] = d[k]
    for k, val in d.items():
        if k not in out and val is not None:
            out[k] = val
    return out


def simplify(v):
    if isinstance(v, dict) and list(v.keys()) == ["default"]:
        return v["default"]
    return v


class Merger:
    def __init__(self, file):
        self.file = file
        self.notes = []

    def note(self, path, message):
        self.notes.append(f"note: {self.file} {'/'.join(path)}: {message}")

    def merge_main(self, b, n, path):
        """Merge a Nova value into a base value, neither split by surface."""
        b, n = norm(b), norm(n)
        out = OrderedDict()
        src = n if has_main(n) else b
        for k in MAIN:
            if k in src:
                out[k] = src[k]
        if "nativeTheme" in src:
            out["nativeTheme"] = src["nativeTheme"]
        for k in A11Y:
            val = n.get(k, b.get(k))
            if val is not None:
                out[k] = val
        extra = (set(b) | set(n)) - set(MAIN) - {"nativeTheme", "comment", *A11Y}
        if extra:
            raise MergeError(f"{path}: unexpected keys {extra}")
        return ordered(list(b.keys()), out)

    def merge_surface(self, bs, ns, n_top, path):
        """Merge one surface; a nested a11y value from the base only survives
        when Nova sets neither the surface's nor the top-level value for it."""
        bs = norm(bs) if bs is not None else OrderedDict()
        if ns is None:
            out = OrderedDict(
                (k, v) for k, v in bs.items() if not (k in A11Y and k in n_top)
            )
        else:
            ns = norm(ns)
            for k in A11Y:
                if k in n_top and k not in ns:
                    bs.pop(k, None)
            out = self.merge_main(bs, ns, path)
        return out or None

    def merge_value(self, B, N, path):
        b, n = norm(B), norm(N)
        b.pop("nova", None)
        if not has_surf(b) and not has_surf(n):
            return simplify(self.merge_main(b, n, path))

        if has_surf(n) and has_main(n):
            raise MergeError(f"{path}: the Nova value mixes surface and main keys")

        if has_main(n):
            # A non-surface Nova value in the shared sheet beats the surface
            # sheets' foundation values; only their a11y values may survive.
            top = OrderedDict((k, v) for k, v in b.items() if k not in SURFACES)
            out = self.merge_main(top, n, path)
            for s in SURFACES:
                if s in b:
                    kept = OrderedDict(
                        (k, v)
                        for k, v in norm(b[s]).items()
                        if k in A11Y and k not in n
                    )
                    if kept:
                        out[s] = kept
                    if set(norm(b[s])) - set(A11Y):
                        self.note(path, f"the base's {s} values are dropped")
            return simplify(ordered(list(b.keys()), out))

        if has_main(b):
            main_b = OrderedDict((k, b.pop(k)) for k in MAIN if k in b)
            self.note(path, "the base's main values are split into surfaces")
            for s in SURFACES:
                merged = norm(b.get(s, OrderedDict()))
                for k, v in main_b.items():
                    merged.setdefault(k, v)
                b[s] = merged

        out = OrderedDict()
        for k in b:
            if k not in SURFACES:
                out[k] = b[k]
        for s in SURFACES:
            if s in n or s in b:
                v = self.merge_surface(b.get(s), n.get(s), n, path + [s])
                if v is not None:
                    out[s] = v
        if "platform" in n:
            out.pop("nativeTheme", None)
            if "nativeTheme" in n:
                out["nativeTheme"] = n["nativeTheme"]
        for k in A11Y:
            if k in n:
                out[k] = n[k]
        extra = set(out) - set(SURFACES) - {"nativeTheme", *A11Y}
        if extra:
            raise MergeError(f"{path}: unexpected keys {extra}")
        return ordered(list(b.keys()), out)

    def walk(self, base, nova, path):
        """Merge `nova` (a Nova file subtree, or None) into `base` in place.
        Returns False if the token should be deleted."""
        if "value" in base:
            value = base["value"]
            inline = value.get("nova") if isinstance(value, dict) else None
            nova_val = None
            if nova is not None and "value" in nova:
                nova_val = nova["value"]
                if nova.get("comment") not in (None, base.get("comment")):
                    self.note(path, "the Nova file's comment is dropped")
                extra = set(nova) - {"value", "comment"}
                if extra:
                    raise MergeError(f"{path}: Nova token node has children {extra}")
            if inline is not None and nova_val is not None:
                raise MergeError(
                    f"{path}: both an inline nova value and a Nova file entry"
                )
            if inline is not None:
                nova_val = inline["value"]
            if base.get("override") and nova_val is None:
                self.note(path, "override token without a Nova value, deleted")
                return False
            if nova_val is not None:
                base["value"] = self.merge_value(value, nova_val, path)
            if inline is not None:
                reason = inline.get("comment", True)
                if "ignoreFigma" in base:
                    raise MergeError(f"{path}: ignoreFigma and an inline nova value")
                items = list(base.items())
                base.clear()
                for k, v in items:
                    if k == "value":
                        base["ignoreFigma"] = reason
                    base[k] = v
            base.pop("override", None)
            if "nova" in base:
                self.note(path, f"dead sibling nova key dropped: {base['nova']}")
                del base["nova"]
            children = [k for k in base if k not in ("value", "comment", "ignoreFigma")]
            if children:
                raise MergeError(f"{path}: token node has children {children}")
            return True
        for k in list(base.keys()):
            if k == "comment" or not isinstance(base[k], dict):
                continue
            if not self.walk(base[k], (nova or {}).get(k), path + [k]):
                del base[k]
        for k in nova or ():
            if k != "comment" and k not in base:
                raise MergeError(f"{path + [k]}: token only in the Nova file")
        return True


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f, object_pairs_hook=OrderedDict)


def dump_json(path, data):
    with open(path, "w", encoding="utf-8") as f:
        f.write(json.dumps(data, indent=2, ensure_ascii=False) + "\n")


def tracked(path):
    return (
        subprocess.run(
            ["git", "ls-files", "--error-unmatch", path],
            cwd=os.path.dirname(path),
            check=False,
            capture_output=True,
        ).returncode
        == 0
    )


def pair(path):
    """(base path, Nova path or None) for a base or a Nova token file."""
    if path.endswith(".nova.tokens.json"):
        base = path[: -len(".nova.tokens.json")] + ".tokens.json"
    elif path.endswith(".tokens.json"):
        base = path
    else:
        raise MergeError(f"{path} is not a *.tokens.json file")
    nova = base[: -len(".tokens.json")] + ".nova.tokens.json"
    if not os.path.exists(base):
        raise MergeError(f"no base file {base}")
    if os.path.exists(nova):
        return base, nova
    if tracked(nova):
        raise MergeError(
            f"{nova} is tracked but missing; restore it, or its override tokens"
            f" would be deleted from {base}"
        )
    return base, None


def collect_pairs(paths):
    """Unique (base, Nova or None) pairs for the given files and directories."""
    files = []
    for p in paths:
        p = os.path.abspath(p)
        if os.path.isdir(p):
            files += sorted(
                os.path.join(p, f) for f in os.listdir(p) if f.endswith(".tokens.json")
            )
        else:
            files.append(p)
    pairs = OrderedDict()
    for f in files:
        base, nova = pair(f)
        pairs[base] = nova
    return list(pairs.items())


def merge(base_path, nova_path):
    """(merged base data, notes, changed); writes nothing."""
    merger = Merger(base_path)
    base = load_json(base_path)
    original = json.loads(json.dumps(base))
    nova = load_json(nova_path) if nova_path else None
    merger.walk(base, nova, [])
    return base, merger.notes, bool(nova_path) or base != original


def update_mozbuild(topsrcdir, base_rel, nova_rel):
    """Point the addon theme inputs at the base file instead of the Nova one."""
    path = os.path.join(topsrcdir, ADDONS_MOZBUILD)
    with open(path, encoding="utf-8") as f:
        text = f.read()
    nova_ref, base_ref = f'"/{nova_rel}"', f'"/{base_rel}"'
    if nova_ref not in text:
        return False
    blocks = re.split(r"(?=^GeneratedFile\()", text, flags=re.M)
    out = []
    for block in blocks:
        lines = []
        for line in block.splitlines(keepends=True):
            if nova_ref in line:
                if base_ref in block:
                    continue
                line = line.replace(nova_ref, base_ref)
            lines.append(line)
        out.append("".join(lines))
    with open(path, "w", encoding="utf-8") as f:
        f.write("".join(out))
    return True


def token_resolve():
    if HERE not in sys.path:
        sys.path.insert(0, HERE)
    return importlib.import_module("token_resolve")


def generated_sheets(topsrcdir):
    """[(realms, [paths relative to topsrcdir])]: dist/ alone, then each group
    of component sheets as `./mach theme resolve-token --check` loads them."""
    tr = token_resolve()
    realms = tuple(r for r, _ in tr.REALMS)
    groups = [(realms, [])]
    for sheet_realms, paths in tr.component_sheets(os.path.join(topsrcdir, DIST)):
        groups.append((sheet_realms, [os.path.relpath(p, topsrcdir) for p in paths]))
    return groups


def snapshot(topsrcdir, groups, dest):
    for rel in [os.path.join(DIST, s) for s in SHEETS] + [
        p for _, paths in groups for p in paths
    ]:
        src = os.path.join(topsrcdir, rel)
        if os.path.exists(src):
            os.makedirs(os.path.dirname(os.path.join(dest, rel)), exist_ok=True)
            shutil.copy2(src, os.path.join(dest, rel))


def nova_on_changes(before_root, after_root, groups):
    """[(realm, sheet, token, environment, before, after)] for every winning
    value that differs in an environment with browser.nova.enabled on."""
    tr = token_resolve()
    out = []
    for realm, importer in tr.REALMS:
        for sheet_realms, paths in groups:
            if realm not in sheet_realms:
                continue
            paths = [p for p in paths if os.path.exists(os.path.join(after_root, p))]
            sa = tr.Sheet(
                os.path.join(before_root, DIST),
                importer,
                [
                    os.path.join(before_root, p)
                    for p in paths
                    if os.path.exists(os.path.join(before_root, p))
                ],
            )
            sb = tr.Sheet(
                os.path.join(after_root, DIST),
                importer,
                [os.path.join(after_root, p) for p in paths],
            )
            feats = sa.features + [f for f in sb.features if f not in sa.features]
            nova = [f for f in feats if tr.pref_of(f) == NOVA_PREF]
            for env in tr.environments(feats):
                if any(f not in env for f in nova):
                    continue
                ea, eb = sa.effective(env), sb.effective(env)
                names = set(ea) | set(eb)
                if paths:
                    names &= set(sa.component) | set(sb.component)
                label = tr.env_label(env, feats, sa.lightweight and sb.lightweight)
                for name in sorted(names):
                    before = ea[name][0] if name in ea else "(undeclared)"
                    after = eb[name][0] if name in eb else "(undeclared)"
                    if tr.squash(before) != tr.squash(after):
                        sheet = ", ".join(os.path.basename(p) for p in paths) or "dist"
                        out.append((realm, sheet, name, label, before, after))
    return out


def buildtokens(topsrcdir, log_path):
    with open(log_path, "w") as log:
        rv = subprocess.call(
            [sys.executable, os.path.join(topsrcdir, "mach"), "buildtokens"],
            cwd=topsrcdir,
            stdout=log,
            stderr=subprocess.STDOUT,
        )
    if rv:
        raise MergeError(f"./mach buildtokens failed, see {log_path}")


def status(topsrcdir):
    return subprocess.check_output(
        ["git", "status", "--porcelain", "--untracked-files=no"],
        cwd=topsrcdir,
        text=True,
    )


def get_parser(prog="./mach theme merge-nova-overrides"):
    ap = argparse.ArgumentParser(
        prog=prog,
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    ap.add_argument(
        "files",
        nargs="+",
        help="*.tokens.json or *.nova.tokens.json files, or directories of them",
    )
    ap.add_argument(
        "--no-verify",
        action="store_true",
        help="Only merge the JSON; don't run ./mach buildtokens or compare the sheets.",
    )
    return ap


def merge_all(paths):
    """[(base, Nova or None, merged data, notes)] for the files that change."""
    results = []
    for base, nova in collect_pairs(paths):
        data, notes, changed = merge(base, nova)
        if changed:
            results.append((base, nova, data, notes))
    return results


def run(topsrcdir, args):
    if not merge_all(args.files):
        print("Nothing to merge.")
        return 0

    artifacts = os.path.join(topsrcdir, "artifacts")
    os.makedirs(artifacts, exist_ok=True)
    groups = before_dir = None
    if not args.no_verify:
        print("Running ./mach buildtokens before the merge...")
        clean = status(topsrcdir)
        buildtokens(topsrcdir, os.path.join(artifacts, "merge-nova-before.log"))
        if status(topsrcdir) != clean:
            print(
                "warning: the generated files were stale before the merge; the"
                " build rewrote some, and those changes are not the merge's"
            )
        groups = generated_sheets(topsrcdir)
        before_dir = tempfile.mkdtemp(prefix="merge-nova-")
        snapshot(topsrcdir, groups, before_dir)

    results = merge_all(args.files)
    pairs = [(base, nova) for base, nova, _, _ in results]
    notes, merged = [], {}
    for base, nova, data, file_notes in results:
        dump_json(base, data)
        notes += file_notes
        if nova:
            os.unlink(nova)
            rel_nova = os.path.relpath(nova, topsrcdir)
            rel_base = os.path.relpath(base, topsrcdir)
            if update_mozbuild(topsrcdir, rel_base, rel_nova):
                print(f"Updated {ADDONS_MOZBUILD}: {rel_nova} -> {rel_base}")
            print(f"Merged {rel_nova} into {rel_base}")
        else:
            print(f"Merged inline nova values in {os.path.relpath(base, topsrcdir)}")
        with open(base, encoding="utf-8") as f:
            merged[base] = f.read()
    for line in notes:
        print(line)

    names = [os.path.basename(nova) for _, nova in pairs if nova]
    if names:
        patterns = [arg for name in names for arg in ("-e", name)]
        found = subprocess.run(
            ["git", "grep", "-F", "-o", *patterns, "--", ":!taskcluster/test/params"],
            cwd=topsrcdir,
            check=False,
            capture_output=True,
            text=True,
        ).stdout.splitlines()
        for line in OrderedDict.fromkeys(found):
            path, _, name = line.rpartition(":")
            print(f"note: {path} mentions {name}")

    if args.no_verify:
        print("Run ./mach buildtokens and commit the generated files with the merge.")
        return 0

    print("Running ./mach buildtokens after the merge...")
    buildtokens(topsrcdir, os.path.join(artifacts, "merge-nova-after.log"))
    failed = False
    for base, text in merged.items():
        with open(base, encoding="utf-8") as f:
            if f.read() != text:
                failed = True
                print(
                    f"FAIL: ./mach buildtokens rewrote {os.path.relpath(base, topsrcdir)}:"
                    " the Figma import disagrees with the merged values (see the diff)"
                )
    changes = nova_on_changes(before_dir, topsrcdir, groups)
    shutil.rmtree(before_dir)
    grouped = OrderedDict()
    for realm, sheet, name, env, before, after in changes:
        grouped.setdefault((realm, sheet, name, before, after), []).append(env)
    for (realm, sheet, name, before, after), envs in grouped.items():
        failed = True
        print(
            f"FAIL: {realm} ({sheet}) {name} [{', '.join(envs)}]: {before} -> {after}"
        )
    if failed:
        return 1
    print(
        "OK: every token resolves to the same value with Nova on, and the build"
        " leaves the merged token files alone."
    )
    return 0
