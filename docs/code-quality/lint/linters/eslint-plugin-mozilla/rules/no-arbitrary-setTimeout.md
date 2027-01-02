# no-arbitrary-setTimeout

Disallows setTimeout with non-zero values in tests. Using arbitrary times for
setTimeout may cause intermittent failures in tests. A value of zero is allowed
as this is letting the event stack unwind, however also consider the use
of `TestUtils.waitForTick`.

The rule applies to browser chrome and xpcshell tests, but not to their head
files, and to `setTimeout` called on any object, such as `content.setTimeout` or
`win.setTimeout`.

## Examples of incorrect code for this rule

```js
await new Promise(resolve => setTimeout(resolve, 100));
await new Promise(resolve => content.setTimeout(resolve, 100));
win.setTimeout(checkPanel, delay);
```

## Examples of correct code for this rule

```js
await BrowserTestUtils.waitForEvent(panel, "popupshown");
await TestUtils.waitForCondition(() => button.disabled, "Button is disabled");
await TestUtils.ensureConditionHolds(() => panel.state == "closed", "Panel stays closed");
await new Promise(resolve => setTimeout(resolve, 0));
```
