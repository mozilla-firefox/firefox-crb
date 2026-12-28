# Measuring a feature and turning it on by default

## Overview

A feature behind a pref needs a decision at some point: turn it on by default, change how
it behaves, or remove it. Trying it, first in the team and then with a small share of
release users, means that this doesn't have to be a guess.

When the answer is to turn it on, the patch can be one line, but it often gets backed out,
because tests in other components relied on the feature being off. A default that is only
on in Nightly also turns off again when the code merges to beta, so **tests have to pass
both ways** until it is on everywhere. Otherwise they start failing on merge day.

## Prerequisites

The feature turns on and off without a restart. See {doc}`add_live_prefs`.

## Steps

### 1. Let the team try it

Using a feature answers questions that designs and discussions can't, especially when the
result depends on real pages, as with a heuristic or a model. Prefs let everyone compare
behaviors in their normal browsing, without a new build for each idea:

- **Turn it on with one pref**, with defaults good enough to use. Add others only for open
  questions, such as whether something happens on its own or when asked.
- **Use a list instead of many prefs** for things of the same kind, such as
  `browser.myFeature.blockedKinds` set to `"recipe,product"`.
- **Put the options in the feature**, such as in a
  {searchfox}`menu <browser/components/aiwindow/ui/modules/SmartActionsMenu.sys.mjs>` shown
  only in Nightly, so that nobody has to look for them in `about:config`.
- **Make feedback easy to act on**, with a command that copies the settings, what the
  feature showed and why, but not the page's text.
- **Keep people's own choice in its own pref**, such as `visible` next to `enabled`.
  Otherwise, hiding the feature changes the pref that Nimbus set, which unenrolls them.

### 2. Decide what the answers would change

Start from the decisions, not from what is easy to count:

| Question | What to record | What it decides |
| --- | --- | --- |
| Do people use it? | When it is shown, and when it is used | On by default, or not |
| Do they keep using it? | The same, over several weeks | Useful, or only new |
| Do they turn it off? | The setting, and where it was changed | Whether it should start on, or be easier to hide |
| Does it work? | Failures with a reason, and how long it takes | What to fix before more people get it |
| Which option is better? | The value of each pref that changes what people see | Which value to keep, and which code to remove |

Agree on the numbers that would mean yes or no **before you look at any**, and leave out
anything that wouldn't change a decision.

### 3. Let Nimbus change the pref

**Files to modify:**

- `toolkit/components/nimbus/FeatureManifest.yaml`

**Code pattern:**

```yaml
myFeature:
  description: Shows the My Feature button in the toolbar.
  owner: my-team@mozilla.com
  hasExposure: false
  variables:
    enabled:
      description: Whether the feature is on.
      type: boolean
      setPref:
        branch: default
        pref: browser.myFeature.enabled
```

**Explanation:**

Do this early, even if no experiment is planned yet: Nimbus can only turn on what is
already in the release that people have. Add a variable for each pref that it should
control.

Enrolling sets the pref and unenrolling restores it, either of which can happen in the
middle of a session. Both call `onUpdate`, so no other code is needed.

With `branch: default`, a value that people set themselves wins over the one from Nimbus.
`branch: user` replaces their value, but is there from the start of the next session. A
feature that reacts to changes rarely needs that.

### 4. Record it with the feature

**Files to modify:**

- `browser/components/myfeature/metrics.yaml`
- `toolkit/components/glean/metrics_index.py`, to list a new `metrics.yaml`
- `browser/components/myfeature/MyFeature.sys.mjs`

**Code pattern:**

```js
lazy.CustomizableUI.createWidget({
  id: "my-feature-button",
  l10nId: "my-feature-button",
  defaultArea: lazy.CustomizableUI.AREA_NAVBAR,
  onCreated: () => Glean.myFeature.shown.record(),
  onCommand: () => Glean.myFeature.used.record(),
});
```

**Explanation:**

Telemetry also has to be in the release before a rollout can use it, so land it with the
feature. See [New Metrics and Pings](/toolkit/components/glean/user/new_definitions_file.md),
[Writing Instrumentation Tests](/toolkit/components/glean/user/instrumentation_tests.md) and
[Data Review](/contributing/data-review.md).

- **Record when it is shown**, not only when it is used, to tell a feature that people
  ignore from one that they never saw. `onCreated` is close enough for a button: it is
  called once for each window. For a panel or a message, record when it opens.
- **Record failures.** Otherwise, a feature that often fails looks like one that nobody
  wants.
- **Record categories, not content**: the kind of page, not its address or text.
- **Record exposure** if only some of those enrolled get to where the feature shows, so
  that the analysis can leave out the others. Call `recordExposureEvent()` there **in every
  branch, also with the feature off**, or there is nobody to compare with. Set
  `hasExposure` to `true` and add an `exposureDescription`.

### 5. Try it with a few people, then decide

- **A rollout** shows whether people use the feature and whether it breaks. It has nothing
  to compare with, so it can't show that the feature caused a change.
- **An experiment** compares people with and without the feature, or with different values
  of a pref. Use one to choose between options, or to check that the feature does no harm
  elsewhere, such as to performance.

If the strings are still in [preview](add_preview_strings.md), limit either to English.

When you read the results, count people, not only clicks: a few people, your own team
included, can make most of them. Wait for at least a full week, since the first days are
mostly curiosity. Don't assume that release users will do what Nightly users do.

Then turn the feature on, change a value and measure again, or remove the feature with its
prefs. Leaving it off with no plan is costly, because both ways have to keep working.

### 6. Change the default

**Files to modify:**

- `browser/app/profile/firefox.js`

**Code pattern:**

```text
#ifdef NIGHTLY_BUILD
pref("browser.myFeature.enabled", true);
#else
pref("browser.myFeature.enabled", false);
#endif
```

**Explanation:**

To turn the feature on in every channel, use a single `pref()` line without the
`#ifdef`.

### 7. Fix the tests that relied on the old default

Run the front-end tests on try before you ask for review, not only the tests of your
component. A new button, menu item or pref can fail tests that never mention your feature.

**Files to modify:**

- Any test that failed, including in other components

**Code pattern:**

```js
add_setup(async function () {
  // Bug NNNNNNN: update this test for My Feature.
  await SpecialPowers.pushPrefEnv({
    set: [["browser.myFeature.enabled", false]],
  });
});
```

**Explanation:**

Turning the pref off, as above, is not always the right fix:

- **The test is for your feature**: set the pref in the test, both on and off.
- **The test is for something else**: make it pass with the feature on, since that is what
  people will have.
- **The test is for what your feature replaces, or can't be fixed yet**: turn the pref off,
  with a comment that names the bug for removing it.

Set the pref as close to the test as you can:

- `SpecialPowers.pushPrefEnv`, in the test or in `add_setup`, is the usual choice.
- `prefs` in `browser.toml` is for values needed when the browser starts. It applies to
  every test in the manifest, so it hides which of them depend on the pref.
- `testing/profiles` changes whole test suites, which then no longer test what people have.
  Avoid it for features.

### 8. Remove the pref

Once the feature is on everywhere, you no longer need to turn it off, and its rollouts and
experiments have ended, file a bug to remove the pref, its Nimbus variable, the code for
when it is off, the test setup from step 7, and the telemetry that only served the decision.

## Verification

The tests of your feature set both values themselves. Run the other tests you changed with
the pref on and off, except those that turn it off:

```bash
./mach mochitest --setpref browser.myFeature.enabled=true path/to/test.js
./mach mochitest --setpref browser.myFeature.enabled=false path/to/test.js
```

## Common Pitfalls

- **Asserting the default in a test**: it fails on merge day if the default is different in
  Nightly.
  - **Solution**: set the value that the test needs.

- **Skipping the test outside of Nightly**: this leaves the feature untested in beta and
  release, where an experiment may turn it on.
  - **Solution**: turn the pref on in the test.

## See Also

- [Setting prefs for tests](/testing/automated-testing/index.md#setting-prefs-that-only-apply-to-certain-tests)
- [Building as beta or release](/setup/configuring_build_options.md#building-as-beta-or-release)
