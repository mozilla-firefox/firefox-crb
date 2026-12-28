# Architecture

Sidebar divides settings between system-wide and per-window configurations. For instance, changing which tools appear in the launcher is a shared preference, while clicking History opens a panel only in the window where the click happened. The launcher and panels send commands to that window's controller rather than coordinating with other windows themselves.

## Shared and per-window responsibilities

```{mermaid}
:caption: A single manager coordinates shared changes, while each browser window has its own controller, state, and UI.

flowchart TD
    manager(["SidebarManager<br/>Application-wide"])
    subgraph browserWindow["One browser window"]
        controller["SidebarController"]
        state["SidebarState"]
        ui["Launcher and panel host"]
        controller -->|Reads and updates| state
        controller -->|Shows and hides panels| ui
        state -->|Applies visibility and sizing| ui
    end
    manager -->|Coordinates shared changes| controller
```

- **SidebarManager** ({searchfox}`SidebarManager.sys.mjs <browser/components/sidebar/SidebarManager.sys.mjs>`) is a singleton. It maintains the default tools and tool migrations, responds to shared preference and toolbar customization changes, and stores fallback state to use when session store data is unavailable. It can act across windows without owning any one window's UI.
- **SidebarController** ({searchfox}`browser-sidebar.js <browser/components/sidebar/browser-sidebar.js>`) owns the panel registry and the commands to show, hide, and switch panels in a window. It connects those commands to the sidebar's browser chrome and manages loading panel documents.
- **SidebarState** ({searchfox}`SidebarState.sys.mjs <browser/components/sidebar/SidebarState.sys.mjs>`) holds the window's state and stores values such as the selected visibility mode and panel width.

## Launcher and panel host

{searchfox}`browser-box.inc.xhtml <browser/base/content/browser-box.inc.xhtml>` defines the launcher and panel as separate siblings. The launcher is the `sidebar-main` custom element, implemented in {searchfox}`sidebar-main.mjs <browser/components/sidebar/sidebar-main.mjs>`. It renders tool buttons and provides a slot for the vertical tab strip.

The panel host, `sidebar-box`, contains the header and a dedicated browser element, `sidebar`. The controller loads a registered panel's URL into that browser, rather than rendering its content in the launcher. In the redesigned sidebar, {searchfox}`sidebar-panel-header.mjs <browser/components/sidebar/sidebar-panel-header.mjs>` implements the shared header. Built-in panels such as History and Customize Sidebar extend {searchfox}`SidebarPage <browser/components/sidebar/sidebar-page.mjs>` for common behavior inside their documents. Customize Sidebar writes preferences, which effectively applies user-selected changes to every window.

## What happens when a user clicks History?

1. The launcher calls `SidebarMain.showView()` with the History command ID (`viewHistorySidebar`) and the button that was clicked. It passes both to `SidebarController.toggle()`.
2. The controller compares the requested command with the open panel. If History is already open, it closes it. Otherwise it calls `show()` to open History, replacing any other open panel.
3. The controller marks the panel open in `SidebarState`, updates the header and selected command, and sets the panel browser's URL from the registry. The History document loads in that browser.
4. Once the panel is shown, the controller emits `SidebarShown`. The user-initiated `show()` path also sends `SidebarFocused` to the panel document so it can handle focus. The startup path, `showInitially()`, does not send the focus event.

## Window lifecycle and integration points

`SidebarController.init()` connects the controller to the window's markup, creates its state if needed, and registers listeners. Initial state is retrieved during delayed startup, when the controller may receive restored state, adopt it from an opener, or use the manager's fallback. `uninit()` removes window listeners and observers as the window closes.

- **SessionStore** ({searchfox}`SessionStore.sys.mjs <browser/components/sessionstore/SessionStore.sys.mjs>`) collects sidebar state through `SidebarController.getUIState()` and passes restored state back through `updateUIState()`.
- **CustomizableUI** ({searchfox}`CustomizableUI.sys.mjs <browser/components/customizableui/CustomizableUI.sys.mjs>`) owns where the tab strip is placed and notifies the controller when its orientation changes. It also notifies the manager about toolbar changes, i.e. removing the Sidebar button.
- **Tabbed Browser** owns the tabs and the tab strip. The Sidebar hosts that same strip in vertical mode and adjusts its orientation and the launcher around it. It does not maintain a separate list of browser tabs.
