# SessionStore API reference

Generated from the JSDoc in
{searchfox}`SessionStore.sys.mjs <browser/components/sessionstore/SessionStore.sys.mjs>`,
so it covers the members that carry a doc comment.

Passing a `getWindowState()` snapshot directly to `setWindowState()` preserves
oversized `history.state` payloads held in memory in the current Firefox process.
The copies returned by `getClosedWindowData()`, `getClosedTabDataForWindow()`, and
`getSavedTabGroups()` omit these in-memory payloads. JSON serialization also
omits them.

## SessionStore

```{js:autoclass} SessionStore
:members:
:exclude-members: SessionStore, browserWindows, orderedBrowserWindows, windows
```
