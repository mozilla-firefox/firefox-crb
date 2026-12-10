/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* exported pairWalk */
/* global parentOf, lockState, finishTransitions, liftRemoteControl, isVisible, textOf */

/* eslint-disable complexity */
/**
 * Walks the subjects and lists the foregrounds that leave the system-color pair of their surface.
 *
 * @param {Window} win The window holding the subjects.
 * @param {object} options
 * @param {string[]|null} options.selectors Subject selectors (">>>" pierces a shadow root), or null to use globalThis.pairWalkSubjects.
 * @param {string[]} options.states "default" or pseudo-class strings such as ":hover:active".
 * @param {string|null} options.surfaceSelector Elements that paint behind their siblings. Climbing from a child to its parent, a painting sibling that matches is the surface; failing that, the first match outside the subject stands in once the walk leaves the subject, preferring the match beside the subject's nearest ancestor.
 */
async function pairWalk(win, { selectors, states, surfaceSelector }) {
  const PAIRS = {
    Canvas: {
      text: ["CanvasText", "LinkText", "VisitedText", "ActiveText", "GrayText"],
      border: ["CanvasText", "ButtonBorder", "GrayText"],
    },
    Field: {
      text: ["FieldText", "GrayText"],
      border: ["FieldText", "ButtonBorder", "GrayText"],
    },
    ButtonFace: {
      text: ["ButtonText", "GrayText"],
      border: ["ButtonText", "ButtonBorder", "GrayText"],
    },
    SelectedItem: { text: ["SelectedItemText"], border: ["SelectedItemText"] },
    Highlight: { text: ["HighlightText"], border: ["HighlightText"] },
    AccentColor: { text: ["AccentColorText"], border: ["AccentColorText"] },
    Mark: { text: ["MarkText"], border: ["MarkText"] },
    // The design system's forced-colors buttons invert their pair on hover and when primary.
    SelectedItemText: { text: ["SelectedItem"], border: ["SelectedItem"] },
    ButtonText: { text: ["ButtonFace"], border: ["ButtonFace"] },
  };
  const FOREGROUNDS = [
    ...new Set(
      Object.values(PAIRS).flatMap(({ text, border }) => [...text, ...border])
    ),
  ];
  const frames = () =>
    new Promise(r =>
      win.requestAnimationFrame(() => win.requestAnimationFrame(r))
    );
  const parseRgb = v => {
    const m = v.match(
      /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/
    );
    return (
      m && {
        rgb: [+m[1], +m[2], +m[3]].map(Math.round).join(","),
        a: m[4] === undefined ? 1 : +m[4],
      }
    );
  };
  const parse = v => {
    let m = parseRgb(v);
    if (m) {
      return m;
    }
    m = v.match(
      /^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.]+))?\)$/
    );
    if (m) {
      return {
        rgb: [m[1], m[2], m[3]].map(x => Math.round(x * 255)).join(","),
        a: m[4] === undefined ? 1 : +m[4],
      };
    }
    // A canvas fillStyle serializes any other color form (e.g. oklch(), lab(), color(display-p3 …)) as sRGB.
    if (!win.CSS.supports("color", v)) {
      return null;
    }
    canvasCtx.fillStyle = v;
    const s = canvasCtx.fillStyle;
    m = s.match(/^#(..)(..)(..)$/);
    return m
      ? {
          rgb: m
            .slice(1)
            .map(x => parseInt(x, 16))
            .join(","),
          a: 1,
        }
      : parseRgb(s);
  };
  const canvasCtx = win.document
    .createElementNS("http://www.w3.org/1999/xhtml", "canvas")
    .getContext("2d");
  // Resolved inside `anchor`, since a color-scheme on the way down changes what Canvas and CanvasText resolve to.
  const sysColors = anchor => {
    const probe = anchor.ownerDocument.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "span"
    );
    (anchor.shadowRoot || anchor).append(probe);
    const names = new Set(
      Object.entries(PAIRS).flatMap(([bg, p]) => [bg, ...p.text, ...p.border])
    );
    const out = {};
    for (const n of names) {
      probe.style.color = n;
      out[n] = parse(win.getComputedStyle(probe).color)?.rgb;
    }
    probe.remove();
    return out;
  };
  const describe = el => {
    let s = el.localName;
    if (el.id) {
      s += "#" + el.id;
    }
    if (typeof el.className == "string" && el.className.trim()) {
      s += "." + el.className.trim().split(/\s+/).join(".");
    }
    return s;
  };
  const queryAll = sel =>
    sel
      .split(">>>")
      .map(x => x.trim())
      .reduce(
        (roots, part) =>
          roots.flatMap(r => [...(r.shadowRoot || r).querySelectorAll(part)]),
        [win.document]
      );
  let subject = null,
    surfaceEl = null,
    surfaces = new Set();
  const canvasRgb = new Map();
  const within = (n, root) => {
    for (; n; n = parentOf(n)) {
      if (n == root) {
        return true;
      }
    }
    return false;
  };
  const childrenOf = n => {
    if (n.shadowRoot) {
      return [...n.shadowRoot.children];
    }
    if (n.localName == "slot" && n.assignedElements().length) {
      return n.assignedElements();
    }
    return [...n.children];
  };
  const surfaceOf = el => {
    for (let c = null, n = el; n && n.nodeType == 1; c = n, n = parentOf(n)) {
      for (const s of c ? childrenOf(n) : []) {
        if (s != c && surfaces.has(s)) {
          const bg = win.getComputedStyle(s).backgroundColor;
          const p = parse(bg);
          if (p && p.a > 0) {
            return { el: s, value: bg, ...p };
          }
        }
      }
      if (surfaceEl && n == parentOf(subject)) {
        const bg = win.getComputedStyle(surfaceEl).backgroundColor;
        const p = parse(bg);
        if (p && p.a > 0) {
          return { el: surfaceEl, value: bg, ...p };
        }
      }
      const bg = win.getComputedStyle(n).backgroundColor;
      const p = parse(bg);
      if (p && p.a > 0) {
        return { el: n, value: bg, ...p };
      }
    }
    // No ancestor paints a background, so the canvas shows through.
    const root = el.ownerDocument.documentElement;
    if (!canvasRgb.has(root)) {
      canvasRgb.set(root, sysColors(root).Canvas);
    }
    return {
      el: root,
      canvas: true,
      value: "Canvas",
      rgb: canvasRgb.get(root),
      a: 1,
    };
  };
  const nameOf = surface =>
    surface.canvas ? "(canvas)" : describe(surface.el);
  // The border colors the stylesheets asked for, read with the forced color adjustment off.
  const authoredBorders = el => {
    const attr = el.getAttribute("style");
    el.style.setProperty("forced-color-adjust", "none", "important");
    const cs = win.getComputedStyle(el),
      out = {};
    for (const side of ["top", "right", "bottom", "left"]) {
      out[side] = cs.getPropertyValue(`border-${side}-color`);
    }
    if (attr === null) {
      el.removeAttribute("style");
    } else {
      el.setAttribute("style", attr);
    }
    return out;
  };
  const walk = function* (el) {
    yield el;
    for (const c of childrenOf(el)) {
      yield* walk(c);
    }
  };

  const isDisabled = el => {
    for (let a = el; a; a = parentOf(a)) {
      if (
        a.nodeType == 1 &&
        (a.hasAttribute("disabled") ||
          a.getAttribute("aria-disabled") == "true")
      ) {
        return true;
      }
    }
    return false;
  };
  const mq = q => win.matchMedia(q).matches;
  const out = {
    regime: {
      forcedColors: mq("(forced-colors)"),
      forcedColorsActive: mq("(forced-colors: active)"),
      prefersContrast: mq("(prefers-contrast)"),
      dark: mq("(prefers-color-scheme: dark)"),
    },
    subjects: [],
  };
  if (!out.regime.prefersContrast && !out.regime.forcedColors) {
    out.warning =
      "neither prefers-contrast nor forced colors: only a background authored as a system color can be judged";
  }
  const subjects = selectors
    ? selectors.flatMap(queryAll)
    : globalThis.pairWalkSubjects || [];
  if (!subjects.length) {
    out.error =
      "no subject: " +
      (selectors
        ? selectors.join(", ")
        : "globalThis.pairWalkSubjects is empty");
  }
  if (surfaceSelector) {
    surfaces = new Set(queryAll(surfaceSelector));
    if (!surfaces.size) {
      out.error = "no surface: " + surfaceSelector;
    }
  }
  const restoreRemoteControl = liftRemoteControl(
    subjects.map(s => s.ownerDocument.documentElement)
  );
  try {
    for (subject of out.error ? [] : subjects) {
      const outside = [...surfaces].filter(s => !within(s, subject));
      surfaceEl = outside[0] || null;
      for (let a = parentOf(subject); a; a = parentOf(a)) {
        const beside = outside.find(s => parentOf(s) == a);
        if (beside) {
          surfaceEl = beside;
          break;
        }
      }
      const sys = sysColors(subject);
      const keywordsFor = rgb => Object.keys(PAIRS).filter(k => sys[k] == rgb);
      const blackIsSystem = Object.values(sys).includes("0,0,0");
      const allowedKind = (kind, surface) => {
        const kws = keywordsFor(surface.rgb);
        const names = [...new Set(kws.flatMap(k => PAIRS[k][kind]))];
        return { kws, names, rgbs: new Set(names.map(n => sys[n])) };
      };
      for (const state of states) {
        const entry = {
          subject: describe(subject),
          state,
          surface: null,
          findings: [],
          notJudged: [],
          invisibleBorders: [],
          checked: 0,
        };
        let clearLocks = () => {};
        if (state != "default") {
          if (typeof InspectorUtils == "undefined") {
            entry.error = "pseudo-class locks need the chrome context";
            out.subjects.push(entry);
            continue;
          }
          const lock = lockState(subject, state);
          clearLocks = lock.clear;
          if (lock.notLocked.length) {
            entry.error = lock.notLocked
              .map(pc => `${pc} is not a pseudo-class InspectorUtils can lock`)
              .join("; ");
            clearLocks();
            out.subjects.push(entry);
            continue;
          }
        }
        finishTransitions(subject.ownerDocument);
        await frames();
        try {
          const own = surfaceOf(subject);
          entry.surface = {
            element: nameOf(own),
            value: own.value,
            keywords: own.a == 1 ? keywordsFor(own.rgb) : [],
          };
          const skipped = new Set();
          for (const el of walk(subject)) {
            if (!isVisible(el)) {
              continue;
            }
            const surface = surfaceOf(el);
            // Under forced colors a fixed background survives only through forced-color-adjust: none, or in chrome's requested state where no rule reduced it to a system color, so a system foreground on it is half a pair.
            const surfaceIsSystem = !!keywordsFor(surface.rgb).length;
            const halfPair =
              surface.a == 1 && !surfaceIsSystem && out.regime.forcedColors;
            if (!halfPair && (surface.a < 1 || !surfaceIsSystem)) {
              if (!skipped.has(surface.el)) {
                skipped.add(surface.el);
                entry.notJudged.push({
                  surface: nameOf(surface),
                  value: surface.value,
                  reason: surface.a < 1 ? "translucent" : "not a system color",
                });
              }
              continue;
            }
            const cs = win.getComputedStyle(el);
            const checks = [];
            const borderSides = ["top", "right", "bottom", "left"].filter(
              side =>
                parseFloat(cs.getPropertyValue(`border-${side}-width`)) > 0 &&
                !["none", "hidden"].includes(
                  cs.getPropertyValue(`border-${side}-style`)
                )
            );
            const authored =
              out.regime.forcedColorsActive && borderSides.length
                ? authoredBorders(el)
                : null;
            const text = textOf(el, cs);
            if (text) {
              checks.push(["-webkit-text-fill-color", text.color, "text"]);
            }
            const svg = el.namespaceURI == "http://www.w3.org/2000/svg";
            // -moz-context-properties does not read back from getComputedStyle, so any image counts as using fill.
            // list-style-image inherits, and only a XUL image paints it.
            const image =
              el.localName == "img" ||
              el.localName == "image" ||
              cs.backgroundImage != "none";
            const fill = parse(cs.fill);
            // No rule set the fill when it is the initial black and no system color is black.
            const initialFill = fill?.rgb == "0,0,0" && !blackIsSystem;
            if ((svg || image) && fill && !initialFill) {
              checks.push(["fill", cs.fill, "text"]);
            }
            if (svg && parse(cs.stroke)) {
              checks.push(["stroke", cs.stroke, "text"]);
            }
            for (const side of borderSides) {
              checks.push([
                `border-${side}-color`,
                cs.getPropertyValue(`border-${side}-color`),
                "border",
                authored && authored[side],
              ]);
            }
            if (cs.outlineStyle != "none" && parseFloat(cs.outlineWidth) > 0) {
              checks.push(["outline-color", cs.outlineColor, "border"]);
            }
            for (const [prop, value, kind, authoredValue] of checks) {
              const p = parse(value);
              if (!p || p.a == 0) {
                continue;
              }
              entry.checked++;
              if (halfPair) {
                const equals = FOREGROUNDS.filter(n => sys[n] == p.rgb);
                if (p.a == 1 && equals.length) {
                  entry.findings.push({
                    element: describe(el),
                    prop,
                    value,
                    equals,
                    problem:
                      "a system foreground on a background that is not a system color",
                    surface: nameOf(surface),
                    surfaceValue: surface.value,
                    surfaceKeywords: [],
                  });
                }
                continue;
              }
              if (kind == "border" && p.a == 1 && p.rgb == surface.rgb) {
                entry.invisibleBorders.push({
                  element: describe(el),
                  prop,
                  value,
                  surface: nameOf(surface),
                });
                continue;
              }
              const allowed = allowedKind(kind, surface);
              if (p.a == 1 && allowed.rgbs.has(p.rgb)) {
                continue;
              }
              // Outside forced colors a disabled element fades its paired foreground by design; under forced colors it paints GrayText.
              if (
                !out.regime.forcedColors &&
                p.a < 1 &&
                allowed.rgbs.has(p.rgb) &&
                isDisabled(el)
              ) {
                continue;
              }
              // Outside forced colors an opaque color that is no system color is the design's own, chosen with the color scheme, and AccentColor stands in for it in the native theme.
              if (
                !out.regime.forcedColors &&
                p.a == 1 &&
                ((p.rgb == sys.AccentColor && p.rgb != surface.rgb) ||
                  !Object.values(sys).includes(p.rgb))
              ) {
                continue;
              }
              const was = authoredValue && parse(authoredValue);
              const spacer = kind == "border" && was && was.a == 0;
              entry.findings.push({
                element: describe(el),
                prop,
                value,
                ...(spacer && {
                  authored: authoredValue,
                  problem:
                    "transparent as authored, painted under forced colors (a spacer border reverts to the element color)",
                }),
                equals: Object.keys(sys).filter(
                  n => sys[n] == p.rgb && p.a == 1
                ),
                surface: nameOf(surface),
                surfaceKeywords: allowed.kws,
                allowed: allowed.names,
              });
            }
          }
        } finally {
          clearLocks();
        }
        if (!entry.checked) {
          entry.warning =
            "checked nothing: no foreground sat on a surface that equals a system color";
        }
        out.subjects.push(entry);
      }
    }
  } finally {
    restoreRemoteControl();
  }
  return out;
}
/* eslint-enable complexity */
