# Adding prefs that change a feature without a restart

## Overview

New features usually start behind a preference that is off by default:

- **Work can land in small parts**, with known gaps left for follow-up bugs.
- **Reviews can go faster**, because a mistake in unfinished code should reach few
  people, even on Nightly. The code that runs with the pref off still needs the usual
  care.
- **People can try it early**: first the team, then a small share of release users
  through [Nimbus](https://experimenter.info/). That helps decide how it should
  behave, and whether to turn it on. See {doc}`change_pref_default`.

A pref doesn't keep a feature secret. People watch for new prefs to find out what is
coming, and some turn them on, so expect bug reports about unfinished work and choose
a name you are happy to see in public.

Nimbus can change a pref **at any time**, and so can people. Code that only reads it at
startup misses this until the next restart, so write the feature to react.

This guide covers prefs read by front-end JavaScript. For C++ and Rust, see
[libpref](/modules/libpref/index.md).

## Prerequisites

Check that you need a pref:

- If only JavaScript reads the value and nobody has to set it locally, you can
  read a Nimbus variable without a pref. See
  [Pref Experiments](https://experimenter.info/platform-guides/desktop/pref-experiments).
- Being unsure about a number is a good reason only if you plan to measure it and
  then remove the pref. See the
  [libpref guidelines](/modules/libpref/index.md#guidelines).

## Steps

### 1. Add the pref with its default value

**Files to modify:**

- `browser/app/profile/firefox.js`, or `modules/libpref/init/all.js` if code
  outside of desktop Firefox reads it

**Code pattern:**

```js
pref("browser.myFeature.enabled", false);
pref("browser.myFeature.refreshDelayMs", 5000);
```

**Explanation:**

Choose names that explain themselves, with the unit for a number. If a pref needs more
than that, explain it next to its declaration in step 2, as for `refreshDelayMs` there, where
people change the code that uses it. Comment here only on the value, such as why it differs
between channels. The same explanation in both places soon disagrees.

### 2. Declare the pref where it is used

**Files to modify:**

- `browser/components/myfeature/MyFeature.sys.mjs`
- `browser/components/myfeature/moz.build`, to list a new module in `MOZ_SRC_FILES`

**Code pattern:**

```js
const lazy = XPCOMUtils.declareLazy({
  enabled: {
    pref: "browser.myFeature.enabled",
    onUpdate: () => MyFeature.update(),
  },
  // Waits for quick tab switches to settle, so that only the last one sends a request.
  refreshDelayMs: { pref: "browser.myFeature.refreshDelayMs" },
});
```

**Explanation:**

Use `XPCOMUtils.declareLazy` in new code, not `defineLazyPreferenceGetter` or repeated
`Services.prefs.get*` calls. The same call declares the modules you need, such as
`CustomizableUI` for step 3. Declare prefs at the top of a `.sys.mjs` module where you
can. For other places, see
[Windows, elements and content processes](#windows-elements-and-content-processes).

- **`onUpdate`** is for something that has to happen when the value changes.
  `refreshDelayMs` doesn't need it, because `lazy.refreshDelayMs` is always current.
- **`transform`** turns the value into something easier to use, such as a
  comma-separated list into a `Set`. It runs once for each change, not for each read.
  Make sure that it can't throw, because people can set the pref to anything: every
  read would then throw, and `onUpdate` wouldn't be called.
- **`default`** should be left out. It is only used when the pref doesn't exist, so here
  it does nothing, and it misleads readers once it differs from step 1. The exceptions
  are a module that some application loads without that pref file, and a
  [type-checked](/code-quality/typescript/index.md) module, where `default` or
  `transform` gives the pref its type.

### 3. Read the pref once, then handle both directions

**Files to modify:**

- `browser/components/myfeature/MyFeature.sys.mjs`
- `browser/components/BrowserComponents.manifest`

**Code pattern:**

```js
export const MyFeature = {
  // Called once at startup, and by onUpdate when the pref changes. onUpdate isn't
  // called until lazy.enabled has been read, which the startup call does.
  update() {
    if (lazy.enabled) {
      lazy.CustomizableUI.createWidget({
        id: "my-feature-button",
        l10nId: "my-feature-button",
        defaultArea: lazy.CustomizableUI.AREA_NAVBAR,
      });
    } else {
      lazy.CustomizableUI.destroyWidget("my-feature-button");
    }
  },
};
```

```text
category browser-idle-startup moz-src:///browser/components/myfeature/MyFeature.sys.mjs MyFeature.update
```

**Explanation:**

**`onUpdate` is not called until something has read the pref**, because the first read
adds the observer. Calling `update()` at [startup](../BrowserStartup.md) does that here.
If your startup code doesn't need the value, read it anyway, with a comment saying why.
This is easy to miss, because it works as soon as any other code reads the pref.

Turning the feature off has to undo what turning it on did: remove the UI, stop timers
and observers, and drop cached results.

`CustomizableUI` updates every open window. The button also needs a string: see
{doc}`add_preview_strings`. For other UI, `EveryWindow` can run your code
for each open and future window.

### 4. Test through the prefs

**Files to modify:**

- `browser/components/myfeature/tests/browser/browser_myFeature_pref.js`
- `browser/components/myfeature/tests/browser/browser.toml`
- `browser/components/myfeature/moz.build`, to list a new `browser.toml` in
  `BROWSER_CHROME_MANIFESTS`

**Code pattern:**

```js
add_task(async function test_toggle_without_restart() {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.myFeature.enabled", true]],
  });
  Assert.ok(document.getElementById("my-feature-button"), "Added when on");

  await SpecialPowers.pushPrefEnv({
    set: [["browser.myFeature.enabled", false]],
  });
  Assert.ok(!document.getElementById("my-feature-button"), "Removed when off");
});
```

**Explanation:**

Change the pref inside the test. Setting it in `browser.toml` only covers the value at
startup.

- If your UI doesn't update right away, wait for the state that the test checks, not for
  a fixed time.
- Set a pref that is read when a window or tab opens before opening it.
- Prefs are restored at the end of the file. To do it sooner, use `popPrefEnv` once for
  each push. `flushPrefEnv` also drops what `add_setup` set.
- If the code under test writes a pref, push it first, even with its current value, so
  that it is restored too.

Prefs also replace test-only hooks, which a
[lint rule](/code-quality/lint/linters/eslint-plugin-mozilla/rules/no-test-only-hooks.md)
warns about. Instead of adding a `setRefreshDelayForTesting()`, set
`browser.myFeature.refreshDelayMs` to a small number.

## Verification

```bash
./mach build
./mach test browser/components/myfeature/tests/browser/browser_myFeature_pref.js
```

Then open two windows and flip the pref in `about:config`. Both should change right away,
each time.

## Windows, elements and content processes

The observer goes away with the object that the pref is declared on, so there is nothing
to unregister. What to watch for depends on where that object is:

- **A `.sys.mjs` module** lives until shutdown. Don't keep a window, document or element
  in it or in its `onUpdate`, which would leak the window. Look up the open windows each
  time.
- **A window's script or a custom element** has its own `onUpdate`, which **can still be
  called after the window closed or the element was removed**, until it is garbage
  collected. If it does more than set a property, first check `window.closed` and, in an
  element, also `isConnected`, which stays true when the window closes.
- **A content process** has its own copy of the module, and calls its own `onUpdate`. In
  a `JSWindowActorChild` module, declare the pref at the top, not on the actor, which
  would add an observer for each document. Only the parent process can set prefs. Web
  content processes get most of them, but
  [not all](/modules/libpref/index.md#sanitized-prefs), so don't keep private data in one.

## Common Pitfalls

- **Reading a lazy pref in another observer of the same pref**: it can still have the old
  value, because each is notified separately, in no order you can rely on. The same goes
  for a second module that declares the pref.
  - **Solution**: react in the pref's own `onUpdate`, where the value is new. Elsewhere,
    use `Services.prefs`. Check for this when converting existing code.

- **Expecting related prefs to change together**: Nimbus sets them one at a time, so the
  first `onUpdate` runs while the others still have their old values.
  - **Solution**: give them the same `onUpdate`, and have it work out what to do from all
    the current values, so that the last call gets it right.

- **Setting the pref in its own `onUpdate`**: this calls it again before the first call
  has finished. If Nimbus set the pref, it also unenrolls the profile, or leaves it
  enrolled without the value that it is counted for.
  - **Solution**: store other state in another pref.

- **Too many prefs**: five on/off prefs have 32 combinations, and tests usually cover only
  a few.
  - **Solution**: check related prefs in one place, such as an `isEnabled` getter, and
    remove each one when its question has an answer.

## See Also

- Example that adds and removes a toolbar button, with the older
  `defineLazyPreferenceGetter`: {searchfox}`ResetPBMPanel.sys.mjs <browser/components/privatebrowsing/ResetPBMPanel.sys.mjs>`
