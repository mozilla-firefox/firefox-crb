"use strict";

/* global ContentTaskUtils */

/**
 * Bug 2099462: widget cards are translucent over a wallpaper, so a dark
 * wallpaper darkens the light-mode card. Field borders and the Focus Timer
 * ring track must still keep 3:1 against the card there.
 */

const NAVY = "#1c2a4a";

test_newtab({
  async before({ pushPrefs }) {
    await pushPrefs(
      // @nova-cleanup(remove-pref): Drop this pref push; Nova is the only layout.
      ["browser.newtabpage.activity-stream.nova.enabled", true],
      ["layout.css.prefers-color-scheme.content-override", 1],
      ["browser.newtabpage.activity-stream.newtabWallpapers.enabled", true],
      [
        "browser.newtabpage.activity-stream.newtabWallpapers.user.enabled",
        true,
      ],
      [
        "browser.newtabpage.activity-stream.newtabWallpapers.wallpaper",
        `solid-color-picker-${NAVY}`,
      ],
      ["browser.newtabpage.activity-stream.widgets.system.enabled", true],
      ["browser.newtabpage.activity-stream.widgets.enabled", true],
      ["browser.newtabpage.activity-stream.widgets.system.lists.enabled", true],
      ["browser.newtabpage.activity-stream.widgets.lists.enabled", true],
      [
        "browser.newtabpage.activity-stream.widgets.system.focusTimer.enabled",
        true,
      ],
      ["browser.newtabpage.activity-stream.widgets.focusTimer.enabled", true]
    );
  },

  test: async function test_widget_contrast_on_dark_wallpaper() {
    const doc = content.document;
    const win = content.window;

    await ContentTaskUtils.waitForCondition(
      () =>
        doc.documentElement.classList.contains("darkWallpaper") &&
        doc.querySelector(".lists") &&
        doc.querySelector(".focus-timer .progress-circle"),
      "Wait for the dark wallpaper and the widgets"
    );

    ok(
      !win.matchMedia("(prefers-color-scheme: dark)").matches,
      "The page is in light mode"
    );

    // Resolve any computed color to sRGB [r, g, b, a] (0-255, alpha 0-1).
    const canvas = doc.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const toRGBA = color => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const over = (top, bottom) => {
      const [r, g, b, a] = top;
      return [
        r * a + bottom[0] * (1 - a),
        g * a + bottom[1] * (1 - a),
        b * a + bottom[2] * (1 - a),
        1,
      ];
    };
    const luminance = rgb => {
      const [r, g, b] = rgb.slice(0, 3).map(v => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a, b) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };

    // The solid NAVY wallpaper sits directly behind the cards. The test body
    // runs in content and cannot see NAVY.
    const wallpaper = toRGBA("#1c2a4a");
    const cardFor = el => {
      const bg = toRGBA(win.getComputedStyle(el).backgroundColor);
      Assert.less(
        bg[3],
        1,
        `${el.className} is translucent over the wallpaper`
      );
      return over(bg, wallpaper);
    };

    // Fields: probe a design-system field inside the Lists card. Widget fields
    // are moz-input-text/moz-input-search, which share this border.
    const lists = doc.querySelector(".lists");
    const listsCard = cardFor(lists);
    const mozInput = doc.createElement("moz-input-text");
    lists.append(mozInput);
    await ContentTaskUtils.waitForCondition(
      () => mozInput.shadowRoot?.querySelector("input"),
      "Wait for moz-input-text to render"
    );
    for (const [name, el] of [
      ["--border-color-interactive", lists],
      ["moz-input-text border", mozInput.shadowRoot.querySelector("input")],
    ]) {
      const style = win.getComputedStyle(el);
      const color = name.startsWith("--")
        ? style.getPropertyValue(name)
        : style.borderTopColor;
      const ratio = contrast(over(toRGBA(color), listsCard), listsCard);
      Assert.greaterOrEqual(
        ratio,
        3,
        `${name} (${color}) has 3:1 against the Lists card (${ratio.toFixed(2)})`
      );
    }
    mozInput.remove();

    // Focus Timer ring track.
    const timer = doc.querySelector(".focus-timer");
    const timerCard = cardFor(timer);
    const ring = win.getComputedStyle(
      timer.querySelector(".progress-circle")
    ).backgroundColor;
    const ringRatio = contrast(over(toRGBA(ring), timerCard), timerCard);
    Assert.greaterOrEqual(
      ringRatio,
      3,
      `Timer ring track (${ring}) has 3:1 against the card (${ringRatio.toFixed(2)})`
    );
  },
});
