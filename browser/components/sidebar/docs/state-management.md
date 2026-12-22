# State Management

Changing the sidebar position in one window moves it in other windows. However, opening History or resizing a panel affects only the window where it happened. The difference is whether the change writes a shared preference or updates that window's `SidebarState`. A new window can start with a copy of another window's state without staying in sync with it.

## What is shared across windows?

| State | Scope | Examples |
| --- | --- | --- |
| Configuration | Profile | Position (`sidebar.position_start`), tab orientation (`sidebar.verticalTabs`), visibility mode (`sidebar.visibility`), configured tools (`sidebar.main.tools`) |
| Panel | Window | Selected panel command (`command`), whether it is open (`panelOpen`), and panel width |
| Launcher | Window | The user's show/hide choice (`userLauncherVisible`), whether the launcher is expanded, and its width |

The visibility mode is shared across windows, but the Sidebar toolbar button acts only on the current window. In `always-show` mode, the launcher stays visible: the button expands or collapses it rather than hiding it. Selecting **Hide tabs and sidebar** (`hide-sidebar`) hides the launcher. The button can then show or hide it in that window without changing the mode, and Firefox can restore that window's choice later.

See [Sidebar Behavior](sidebar-behavior.md#visibility-modes) for what the toolbar button and launcher do in each mode.

## Where does a new window get its initial state?

`SidebarController.startDelayedLoad()` checks the following sources for a regular browser window. If the window has an opener that is closed, is not a chrome window, or fails the legacy sidebar's privacy check, delayed startup returns before reaching the fallback.

```{mermaid}
:caption: Delayed startup uses an eligible opener, session store, or backup state.

flowchart TD
    start(["Delayed startup"]) -->|Check the opener| opener{"Can the window adopt state?"}
    opener -->|Yes| adopt["Apply the opener's snapshot"]
    opener -->|No usable snapshot| session{"Has SessionStore supplied state?"}
    session -->|Yes| restored["Keep it or wait for restore to finish"]
    session -->|No| backup["Apply backup state"]
```

- **Opener:** When adoption is possible, the controller applies a snapshot from the opener. For example, a new window can open the same History panel at the same width. Closing or resizing it afterward doesn't affect the opener.
- **SessionStore:** If SessionStore has passed in state, the controller waits for the restore notification if needed. If the initial state has already been applied, delayed startup leaves it in place rather than overwriting it with backup state.
- **Backup:** With no opener snapshot or SessionStore state to apply, the controller uses the manager's backup. If that doesn't supply a value, the window uses its defaults.

## Saving and restoring a snapshot

{searchfox}`SessionStore <browser/components/sessionstore/SessionStore.sys.mjs>` saves the result of `SidebarController.getUIState()` alongside each window's session data. It passes the saved snapshot back to `updateUIState()` when restoring a window. `SidebarState.getProperties()` decides which fields of `SidebarState` to persist.

The last browser window to close also hands its snapshot to {searchfox}`SidebarManager <browser/components/sidebar/SidebarManager.sys.mjs>`, which writes it to `sidebar.backupState`. Although that snapshot lives in a preference, it is a fallback for initialization, not a live setting that keeps windows synchronized. It can be used when no session is restored, including configurations that don't remember history.

### Private windows

Opener adoption and session persistence are separate. In the redesigned sidebar, a private window can adopt sidebar UI state, such as panel selection and width, from a non-private opener. The legacy sidebar requires matching privacy modes for adoption.

{searchfox}`SessionSaver <browser/components/sessionstore/SessionSaver.sys.mjs>` filters private windows out of the session written to disk. The sidebar backup preference is separate from that session file.
