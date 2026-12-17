# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Serialize the structured clone corpus with a given Firefox binary.

Usage:
    ./mach python dom/base/test/structuredclone/generate_sc_golden.py \
        --binary /path/to/firefox/firefox [--binary ...] [--check]

Writes golden/firefox-<version>.json for each binary and refreshes
golden/index.json, which test_structuredclone_compat.html reads.

With --check, instead reads every golden file with each binary and reports
entries that do not deserialize to the expected value. This runs the same
comparison as the mochitest against release builds.
"""

import argparse
import json
import os
import sys
import tempfile

from marionette_driver.marionette import Marionette

HERE = os.path.dirname(os.path.abspath(__file__))
GOLDEN = os.path.join(HERE, "golden")

# Data is produced the way session store gets it: the page stores each value
# as its history state, which Gecko serializes with nsStructuredCloneContainer,
# and the parent process reads the bytes back off the session history entry.
CONTENT_NAMES_SCRIPT = """
return StructuredCloneCorpus.ENTRIES.map(([name]) => name);
"""

CONTENT_STORE_SCRIPT = """
const [index, resolve] = arguments;
(async () => {
  const [, builder] = StructuredCloneCorpus.ENTRIES[index];
  try {
    const value = await builder(window);
    history.replaceState(value, "", "#" + index);
    return { ok: true };
  } catch (e) {
    return { error: String(e) };
  }
})().then(resolve);
"""

CHROME_READ_SCRIPT = """
const [index, resolve] = arguments;
(async () => {
  const sh = gBrowser.selectedBrowser.browsingContext.sessionHistory;
  for (let tries = 0; tries < 500; tries++) {
    const entry = sh.getEntryAtIndex(sh.index);
    if (entry.URI.ref === String(index) && entry.stateData) {
      return {
        data: entry.stateData.getDataAsBase64(),
        formatVersion: entry.stateData.formatVersion,
      };
    }
    await new Promise(r => setTimeout(r, 10));
  }
  return { error: "timed out waiting for session history state" };
})().then(resolve, e => resolve({ error: String(e) }));
"""

CHROME_INFO_SCRIPT = """
return {
  version: Services.appinfo.version,
  buildID: Services.appinfo.appBuildID,
};
"""


CHECK_SCRIPT = """
const [goldens, resolve] = arguments;
(async () => {
  const corpus = await StructuredCloneCorpus.build(window);
  const out = { version: Services.appinfo.version, failures: {} };
  const major = v => parseInt(v);
  for (const [file, golden] of Object.entries(goldens)) {
    if (major(golden.version) > major(out.version)) {
      continue;
    }
    const results = await StructuredCloneCorpus.checkGolden(
      window, file, golden, corpus
    );
    out.failures[file] = results.filter(r => r.actual !== r.expected);
    out.failures[file].known = results.filter(
      r => r.actual !== r.expected && r.knownIssue
    ).length;
    out.failures[file].total = results.length;
  }
  return JSON.stringify(out, (k, v) =>
    Array.isArray(v) && "total" in v
      ? { total: v.total, known: v.known, failed: [...v] }
      : v
  );
})().then(resolve, e => resolve(JSON.stringify({ fatal: String(e) })));
"""


def start(binary):
    m = Marionette(bin=binary, app="fxdesktop", headless=True, port=0)
    m.start_session()
    m.timeout.script = 300
    return m


def run_check(binary, corpus_source, goldens):
    m = start(binary)
    try:
        with m.using_context(m.CONTEXT_CHROME):
            result = json.loads(
                m.execute_async_script(
                    corpus_source + CHECK_SCRIPT,
                    script_args=[goldens],
                    new_sandbox=False,
                )
            )
    finally:
        m.cleanup()
    if "fatal" in result:
        raise RuntimeError(f"{binary}: {result['fatal']}")
    return result


def run_generate(binary, corpus_source):
    page = os.path.join(tempfile.mkdtemp(), "sc_golden.html")
    with open(page, "w") as fh:
        fh.write("<!DOCTYPE html><title>structured clone golden data</title>")

    m = start(binary)
    try:
        with m.using_context(m.CONTEXT_CHROME):
            out = m.execute_script(CHROME_INFO_SCRIPT)
        out["entries"] = {}
        out["skipped"] = {}
        m.navigate("file://" + page)
        names = m.execute_script(corpus_source + CONTENT_NAMES_SCRIPT)
        for index, name in enumerate(names):
            stored = m.execute_async_script(
                corpus_source + CONTENT_STORE_SCRIPT, script_args=[index]
            )
            if "error" in stored:
                out["skipped"][name] = stored["error"]
                continue
            with m.using_context(m.CONTEXT_CHROME):
                read = m.execute_async_script(CHROME_READ_SCRIPT, script_args=[index])
            if "error" in read:
                out["skipped"][name] = read["error"]
            else:
                out["entries"][name] = read["data"]
                if read.get("formatVersion") is not None:
                    out["formatVersion"] = read["formatVersion"]
    finally:
        m.cleanup()
    return out


def check(binaries, corpus_source):
    with open(os.path.join(GOLDEN, "index.json")) as fh:
        files = json.load(fh)
    goldens = {}
    for f in files:
        with open(os.path.join(GOLDEN, f)) as fh:
            goldens[f] = json.load(fh)

    failed = False
    for binary in binaries:
        result = run_check(binary, corpus_source, goldens)
        print(f"Reading with Firefox {result['version']}:")
        for f, r in result["failures"].items():
            print(f"  {f}: {r['total'] - len(r['failed'])}/{r['total']} ok")
            for fail in r["failed"]:
                if fail.get("knownIssue"):
                    print(f"    known {fail['name']}: {fail['knownIssue']}")
                    continue
                failed = True
                print(f"    FAIL {fail['name']}")
                print(f"      got:      {fail['actual'][:300]}")
                print(f"      expected: {fail['expected'][:300]}")
    return 1 if failed else 0


def write_index():
    files = sorted(
        (f for f in os.listdir(GOLDEN) if f.startswith("firefox-")),
        key=lambda f: [
            int(p) if p.isdigit() else p
            for p in f[len("firefox-") : -len(".json")].replace("esr", "").split(".")
        ],
    )
    with open(os.path.join(GOLDEN, "index.json"), "w") as fh:
        json.dump(files, fh, indent=2)
        fh.write("\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--binary", action="append", required=True)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()

    with open(os.path.join(HERE, "sc_corpus.js")) as fh:
        corpus_source = fh.read()

    if args.check:
        return check(args.binary, corpus_source)

    os.makedirs(GOLDEN, exist_ok=True)
    for binary in args.binary:
        result = run_generate(binary, corpus_source)
        name = f"firefox-{result['version']}.json"
        with open(os.path.join(GOLDEN, name), "w") as fh:
            json.dump(result, fh, indent=1, sort_keys=True)
            fh.write("\n")
        print(
            f"{name}: {len(result['entries'])} entries, "
            f"{len(result['skipped'])} skipped",
            file=sys.stderr,
        )
        for k, v in sorted(result["skipped"].items()):
            print(f"  skipped {k}: {v}", file=sys.stderr)
    write_index()
    return 0


if __name__ == "__main__":
    sys.exit(main())
