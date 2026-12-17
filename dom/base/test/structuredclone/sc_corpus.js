/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// A corpus of values to be serialized by one version of Firefox and
// deserialized by later versions. This file is also injected into old release
// builds by generate_sc_golden.py, so it must only use JS and DOM features
// that every version we generate golden data from supports. A builder that
// throws (eg because the type did not exist yet) just skips that entry.
//
// Entry names are persisted in golden files: never rename or remove an entry,
// and never change the value an existing entry builds. Add new entries
// instead.

/* exported StructuredCloneCorpus */
var StructuredCloneCorpus = (function () {
  function typedArrayEntries() {
    const kinds = [
      ["Int8Array", [0, -1, 127, -128]],
      ["Uint8Array", [0, 1, 255]],
      ["Uint8ClampedArray", [0, 128, 255]],
      ["Int16Array", [0, -1, 32767, -32768]],
      ["Uint16Array", [0, 1, 65535]],
      ["Int32Array", [0, -1, 2147483647, -2147483648]],
      ["Uint32Array", [0, 1, 4294967295]],
      ["Float32Array", [0, -0, 1.5, NaN, Infinity]],
      ["Float64Array", [0, -0, Math.PI, NaN, -Infinity, 5e-324]],
      ["BigInt64Array", [0n, -1n, 2n ** 63n - 1n]],
      ["BigUint64Array", [0n, 1n, 2n ** 64n - 1n]],
      ["Float16Array", [0, -0, 1.5, NaN, 65504]],
    ];
    return kinds.map(([ctor, values]) => [
      `typedarray/${ctor}`,
      g => new g[ctor](values),
    ]);
  }

  const ENTRIES = [
    ["primitive/undefined", () => undefined],
    ["primitive/null", () => null],
    ["primitive/true", () => true],
    ["primitive/false", () => false],
    ["number/zero", () => 0],
    ["number/negative-zero", () => -0],
    ["number/NaN", () => NaN],
    ["number/Infinity", () => Infinity],
    ["number/-Infinity", () => -Infinity],
    ["number/double", () => 1.5],
    ["number/int32-max", () => 2147483647],
    ["number/int32-min", () => -2147483648],
    ["number/2^53", () => 2 ** 53],
    ["number/min-subnormal", () => 5e-324],
    ["string/empty", () => ""],
    ["string/latin1", () => "hello, w\xf6rld"],
    ["string/two-byte", () => "héllo ☃ 𝄞"],
    ["string/lone-surrogate", () => "a\ud800b"],
    ["string/long", () => "abcdefghij".repeat(1000)],
    ["string/nul", () => "a\0b"],
    ["bigint/zero", () => 0n],
    ["bigint/negative", () => -1n],
    ["bigint/large", () => 2n ** 100n],
    ["bigint/large-negative", () => -(2n ** 200n) + 7n],
    ["boxed/Boolean", () => new Boolean(false)],
    ["boxed/Number", () => new Number(-0)],
    ["boxed/String", () => new String("boxed ☃")],
    ["boxed/BigInt", () => Object(2n ** 70n)],
    ["date/epoch", () => new Date(0)],
    ["date/invalid", () => new Date(NaN)],
    ["date/max", () => new Date(8.64e15)],
    ["date/fractional", () => new Date(1234567890123)],
    ["regexp/simple", () => /a+b/],
    ["regexp/flags", () => /x.y/gimsuy],
    ["regexp/hasIndices", () => new RegExp("q", "d")],
    ["regexp/unicodeSets", () => new RegExp("[\\p{L}--[a-z]]", "v")],
    ["regexp/escaped-source", () => new RegExp("/\n ", "")],
    ["object/empty", () => ({})],
    [
      "object/nested",
      () => ({ a: 1, b: { c: [1, "two", { d: null }] }, "": "empty key" }),
    ],
    [
      "object/index-keys",
      () => ({ 2: "two", 0: "zero", 4294967295: "max", x: "x", "-1": "neg" }),
    ],
    [
      "object/many-props",
      () => {
        const o = {};
        for (let i = 0; i < 200; i++) {
          o["p" + i] = i;
        }
        return o;
      },
    ],
    ["array/empty", () => []],
    ["array/dense", () => [1, "a", null, undefined, true, 2.5]],
    // eslint-disable-next-line no-sparse-arrays
    ["array/sparse", () => [, 1, , 3, ,]],
    [
      "array/large-sparse",
      () => {
        const a = [];
        a[100000] = "end";
        a[5] = "five";
        return a;
      },
    ],
    [
      "array/extra-props",
      () => {
        const a = [1, 2];
        a.extra = "prop";
        return a;
      },
    ],
    ["map/empty", () => new Map()],
    [
      "map/mixed",
      () =>
        new Map([
          [1, "one"],
          ["1", "string one"],
          [{ k: 1 }, [2]],
          [NaN, "nan"],
          [-0, "zero"],
        ]),
    ],
    ["set/empty", () => new Set()],
    ["set/mixed", () => new Set([1, "1", { s: 1 }, NaN, undefined])],
    [
      "graph/self-cycle",
      () => {
        const o = { name: "self" };
        o.self = o;
        return o;
      },
    ],
    [
      "graph/shared",
      () => {
        const shared = { shared: true };
        return [shared, { inner: shared }, new Map([[shared, shared]])];
      },
    ],
    [
      "graph/cycle-through-containers",
      () => {
        const m = new Map();
        const s = new Set([m]);
        const a = [s];
        m.set("a", a);
        return a;
      },
    ],
    ["arraybuffer/empty", () => new ArrayBuffer(0)],
    ["arraybuffer/bytes", () => new Uint8Array([1, 2, 3, 250, 0, 7]).buffer],
    [
      "arraybuffer/resizable",
      () => {
        const ab = new ArrayBuffer(4, { maxByteLength: 16 });
        new Uint8Array(ab).set([9, 8, 7, 6]);
        if (!ab.resizable) {
          throw new Error("resizable ArrayBuffer not supported");
        }
        return ab;
      },
    ],
    ...typedArrayEntries(),
    [
      "typedarray/offset-view",
      () => new Int16Array(new Uint8Array(16).map((_, i) => i).buffer, 4, 3),
    ],
    [
      "typedarray/shared-buffer",
      () => {
        const ab = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
        return [new Uint8Array(ab, 2, 2), new Uint32Array(ab, 4, 1), ab];
      },
    ],
    [
      "typedarray/length-tracking",
      () => {
        const ab = new ArrayBuffer(8, { maxByteLength: 32 });
        if (!ab.resizable) {
          throw new Error("resizable ArrayBuffer not supported");
        }
        return new Uint8Array(ab, 2);
      },
    ],
    [
      "dataview/simple",
      () => new DataView(new Uint8Array([1, 2, 3, 4, 5]).buffer, 1, 3),
    ],
    ["error/Error", () => new Error("plain message")],
    ["error/TypeError", () => new TypeError("type message")],
    ["error/RangeError", () => new RangeError("")],
    ["error/SyntaxError", () => new SyntaxError("syntax")],
    ["error/ReferenceError", () => new ReferenceError("ref")],
    ["error/EvalError", () => new EvalError("eval")],
    ["error/URIError", () => new URIError("uri")],
    [
      "error/cause",
      () => new Error("outer", { cause: new TypeError("inner") }),
    ],
    ["error/cause-primitive", () => new Error("outer", { cause: 17 })],
    [
      "dom/ImageData",
      g =>
        new g.ImageData(
          new g.Uint8ClampedArray([1, 2, 3, 4, 5, 6, 7, 8]),
          2,
          1
        ),
    ],
    [
      "dom/ImageData-display-p3",
      g => {
        const id = new g.ImageData(
          new g.Uint8ClampedArray([10, 20, 30, 40]),
          1,
          1,
          { colorSpace: "display-p3" }
        );
        if (id.colorSpace !== "display-p3") {
          throw new Error("ImageData colorSpace not supported");
        }
        return id;
      },
    ],
    ["dom/DOMPoint", g => new g.DOMPoint(1, -2, 3.5, 4)],
    ["dom/DOMPointReadOnly", g => new g.DOMPointReadOnly(0, NaN, -0, 1)],
    ["dom/DOMRect", g => new g.DOMRect(1, 2, 3, 4)],
    ["dom/DOMRectReadOnly", g => new g.DOMRectReadOnly(-1, -2, 30, 40)],
    [
      "dom/DOMQuad",
      g =>
        new g.DOMQuad(
          new g.DOMPoint(0, 0),
          new g.DOMPoint(1, 0),
          new g.DOMPoint(1, 1, 2, 3),
          new g.DOMPoint(0, 1)
        ),
    ],
    ["dom/DOMMatrix-2d", g => new g.DOMMatrix([1, 2, 3, 4, 5, 6])],
    [
      "dom/DOMMatrix-3d",
      g =>
        new g.DOMMatrix([
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
        ]),
    ],
    ["dom/DOMMatrixReadOnly", g => new g.DOMMatrixReadOnly("rotate(30deg)")],
    ["dom/DOMException", g => new g.DOMException("not here", "NotFoundError")],
    ["dom/DOMException-custom-name", g => new g.DOMException("msg", "MyError")],
    [
      "dom/CryptoKey-aes",
      g =>
        g.crypto.subtle.importKey(
          "raw",
          new Uint8Array(16).map((_, i) => i * 3),
          { name: "AES-GCM" },
          true,
          ["encrypt", "decrypt"]
        ),
    ],
    [
      "dom/CryptoKey-hmac",
      g =>
        g.crypto.subtle.importKey(
          "raw",
          new Uint8Array(32).map((_, i) => 255 - i),
          { name: "HMAC", hash: "SHA-256" },
          true,
          ["sign"]
        ),
    ],
    [
      "dom/CryptoKey-ec-public",
      g =>
        g.crypto.subtle.importKey(
          "jwk",
          {
            kty: "EC",
            crv: "P-256",
            x: "f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU",
            y: "x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0",
          },
          { name: "ECDSA", namedCurve: "P-256" },
          true,
          ["verify"]
        ),
    ],
    [
      "dom/CryptoKey-aes-nonextractable",
      g =>
        g.crypto.subtle.importKey(
          "raw",
          new Uint8Array(16).fill(7),
          { name: "AES-CBC" },
          false,
          ["encrypt"]
        ),
    ],
    [
      "mixed/session-state-like",
      g => ({
        title: "Page ☃",
        scroll: { x: 0, y: 1234.5 },
        when: new Date(1700000000000),
        tags: new Set(["a", "b"]),
        thumb: new g.ImageData(new g.Uint8ClampedArray(16).fill(200), 2, 2),
        history: [
          { url: "https://example.com/", state: new Map([["k", [1n]]]) },
        ],
      }),
    ],
  ];

  // Entries that a given golden file is known not to round-trip, with the
  // reason. Keyed by golden file name, then entry name.
  const SHIFTED_ERRORS = {
    "error/SyntaxError": "bug 2105629: JSExnType renumbered by SuppressedError",
    "error/TypeError": "bug 2105629: JSExnType renumbered by SuppressedError",
    "error/URIError": "bug 2105629: JSExnType renumbered by SuppressedError",
    "error/cause": "bug 2105629: JSExnType renumbered by SuppressedError",
  };
  const KNOWN_ISSUES = {
    "firefox-128.0.json": SHIFTED_ERRORS,
    "firefox-135.0.json": SHIFTED_ERRORS,
    "firefox-140.0.json": SHIFTED_ERRORS,
  };

  async function build(global) {
    const entries = [];
    for (const [name, builder] of ENTRIES) {
      try {
        entries.push({ name, value: await builder(global) });
      } catch (e) {
        entries.push({ name, error: String(e) });
      }
    }
    return entries;
  }

  // Firefox versions before 163 also require the structured clone format
  // version that session store recorded alongside the data.
  function deserialize(global, base64, formatVersion = 8) {
    const container = global.Cc[
      "@mozilla.org/docshell/structured-clone-container;1"
    ].createInstance(global.Ci.nsIStructuredCloneContainer);
    container.initFromBase64(base64, formatVersion);
    return container.deserializeToJsval();
  }

  // Convert a value into a JSON-compatible tree that captures everything
  // structured cloning is supposed to preserve, so that two values can be
  // compared by comparing their descriptions.
  async function describe(global, root) {
    const seen = new Map();
    const toString = v => Object.prototype.toString.call(v);

    function num(n) {
      if (Object.is(n, -0)) {
        return "-0";
      }
      if (typeof n === "number" && !Number.isFinite(n)) {
        return String(n);
      }
      return n;
    }

    function isDOM(name, v) {
      const iface = global[name];
      return (
        iface && typeof iface.isInstance === "function" && iface.isInstance(v)
      );
    }

    async function describeDOM(v, out) {
      if (isDOM("ImageData", v)) {
        out.ImageData = {
          width: v.width,
          height: v.height,
          colorSpace: v.colorSpace,
          data: Array.from(v.data),
        };
      } else if (isDOM("DOMPointReadOnly", v)) {
        out[isDOM("DOMPoint", v) ? "DOMPoint" : "DOMPointReadOnly"] = [
          v.x,
          v.y,
          v.z,
          v.w,
        ].map(num);
      } else if (isDOM("DOMRectReadOnly", v)) {
        out[isDOM("DOMRect", v) ? "DOMRect" : "DOMRectReadOnly"] = [
          v.x,
          v.y,
          v.width,
          v.height,
        ].map(num);
      } else if (isDOM("DOMQuad", v)) {
        out.DOMQuad = [];
        for (const p of [v.p1, v.p2, v.p3, v.p4]) {
          out.DOMQuad.push(await d(p));
        }
      } else if (isDOM("DOMMatrixReadOnly", v)) {
        out[isDOM("DOMMatrix", v) ? "DOMMatrix" : "DOMMatrixReadOnly"] = {
          is2D: v.is2D,
          values: Array.from(v.toFloat64Array()).map(num),
        };
      } else if (isDOM("DOMException", v)) {
        out.DOMException = { name: v.name, message: v.message, code: v.code };
      } else if (isDOM("CryptoKey", v)) {
        out.CryptoKey = {
          type: v.type,
          extractable: v.extractable,
          algorithm: JSON.parse(
            JSON.stringify(v.algorithm, (k, x) =>
              ArrayBuffer.isView(x) ? Array.from(x) : x
            )
          ),
          usages: Array.from(v.usages).sort(),
        };
        if (v.extractable) {
          out.CryptoKey.jwk = await global.crypto.subtle.exportKey("jwk", v);
        }
      } else {
        return false;
      }
      return true;
    }

    async function describeBuiltin(v, out) {
      const dprops = async obj => {
        const r = {};
        for (const key of Object.keys(obj)) {
          r[key] = await d(obj[key]);
        }
        return r;
      };

      const tag = toString(v);
      switch (tag) {
        case "[object Boolean]":
        case "[object Number]":
        case "[object String]":
        case "[object BigInt]":
          out.boxed = await d(v.valueOf());
          break;
        case "[object Date]":
          out.Date = num(v.getTime());
          break;
        case "[object RegExp]":
          out.RegExp = { source: v.source, flags: v.flags };
          break;
        case "[object Map]": {
          const m = [];
          for (const [k, x] of v) {
            m.push([await d(k), await d(x)]);
          }
          out.Map = m;
          break;
        }
        case "[object Set]": {
          const s = [];
          for (const x of v) {
            s.push(await d(x));
          }
          out.Set = s;
          break;
        }
        case "[object ArrayBuffer]":
          out.ArrayBuffer = {
            bytes: Array.from(new Uint8Array(v)),
            maxByteLength: v.resizable ? v.maxByteLength : undefined,
          };
          break;
        case "[object Error]":
          out.Error = {
            name: v.name,
            message: v.message,
            hasCause: Object.hasOwn(v, "cause"),
            cause: Object.hasOwn(v, "cause") ? await d(v.cause) : undefined,
          };
          break;
        case "[object Array]": {
          const own = Object.keys(v);
          out.Array = { length: v.length, props: {} };
          for (const key of own) {
            out.Array.props[key] = await d(v[key]);
          }
          break;
        }
        case "[object Object]":
          out.Object = await dprops(v);
          break;
        default:
          if (ArrayBuffer.isView(v)) {
            const view = {
              ctor: tag,
              byteOffset: v.byteOffset,
              byteLength: v.byteLength,
              buffer: await d(v.buffer),
            };
            if (tag !== "[object DataView]") {
              view.length = v.length;
              view.values = Array.from(v, x =>
                typeof x === "bigint" ? x.toString() : num(x)
              );
            }
            out.View = view;
          } else {
            out.unknown = tag;
          }
      }
    }

    async function d(v) {
      switch (typeof v) {
        case "undefined":
          return { undefined: true };
        case "number":
          return { number: num(v) };
        case "bigint":
          return { bigint: v.toString() };
        case "string":
        case "boolean":
          return v;
        case "symbol":
        case "function":
          return { unexpected: typeof v };
      }
      if (v === null) {
        return null;
      }
      if (seen.has(v)) {
        return { ref: seen.get(v) };
      }
      const id = seen.size;
      seen.set(v, id);
      const out = { id };

      if (!(await describeDOM(v, out))) {
        await describeBuiltin(v, out);
      }
      return out;
    }

    return d(root);
  }

  // Deserialize every entry of a golden file and compare it with what the
  // current build's corpus produces. Returns
  // [{ name, actual, expected, knownIssue }], where actual and expected are
  // equal strings when the entry is fine.
  async function checkGolden(global, file, golden, corpus) {
    const knownIssues = KNOWN_ISSUES[file] || {};
    const byName = new Map(corpus.map(e => [e.name, e]));
    const results = [];
    for (const name of Object.keys(golden.entries)) {
      const entry = byName.get(name);
      let expected;
      if (!entry) {
        expected = "entry is missing from sc_corpus.js";
      } else if ("error" in entry) {
        expected = `current build cannot construct it: ${entry.error}`;
      } else {
        expected = JSON.stringify(await describe(global, entry.value));
      }
      let actual;
      try {
        actual = JSON.stringify(
          await describe(
            global,
            deserialize(global, golden.entries[name], golden.formatVersion)
          )
        );
      } catch (e) {
        actual = `deserialization failed: ${e}`;
      }
      results.push({ name, actual, expected, knownIssue: knownIssues[name] });
    }
    return results;
  }

  return { build, deserialize, describe, checkGolden, ENTRIES };
})();
