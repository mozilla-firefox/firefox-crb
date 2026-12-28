# Sidebar Behavior

A **collapsed** launcher is still visible, but narrower than an expanded launcher. A **hidden** launcher is not visible at all. Opening or closing a panel is a separate action from expanding or hiding the launcher.

## Visibility modes

The tab orientation determines which modes are available in **Customize Sidebar**. The values in parentheses are the corresponding values of `sidebar.visibility`.

| Tabs | Setting | Launcher Behavior | Toolbar Button Behavior |
| --- | --- | --- | --- |
| Vertical | Neither **Expand sidebar on hover** nor **Hide tabs and sidebar** is selected (`always-show`, the default) | The launcher is always visible. | Expands or collapses the launcher without hiding it or closing a panel. |
| Vertical | **Expand sidebar on hover** (`expand-on-hover`) | The collapsed launcher expands when the pointer rests on it and collapses when the pointer leaves. | Expands or collapses the launcher. Manually expanding keeps it open without hovering; collapsing resumes hover behavior. |
| Vertical | **Hide tabs and sidebar** (`hide-sidebar`) | Hides the launcher, including vertical tabs. | Shows the expanded launcher or hides the launcher and any open panel. A panel hidden this way can reopen the next time the launcher is shown. |
| Horizontal | **Open tools from sidebar** selected (`hide-on-close`, the default) | The launcher can be shown or hidden. It doesn't expand on hover. | Shows the launcher or hides it together with any open panel. A panel hidden this way can reopen the next time the launcher is shown. |
| Horizontal | **Open tools from sidebar** cleared (`hide-launcher`) | The launcher stays hidden. The open panel has a switcher in its header instead of a plain title. | Opens or closes the panel without showing the launcher. Reopening returns to the last panel if it is still available. |

## Opening, switching, and closing panels

- **Open or switch.** A launcher tool opens its panel in the current window, replacing any other open panel. Activating the tool for the open panel again closes it. In `hide-launcher`, use the header switcher to choose another panel instead.
- **Use a menu or shortcut.** A panel command, such as the History shortcut, can open a panel while the launcher is hidden. Opening, switching, or closing a panel this way does not reveal the launcher. The **Toggle Sidebar** shortcut does the same thing as the toolbar button in the current mode.
- **Close the panel or hide the sidebar.** In modes with a launcher, using the panel's close button dismisses that panel, so it won't automatically reopen. Hiding the sidebar with the toolbar button in `hide-sidebar` or `hide-on-close` remembers the panel instead. In `hide-launcher`, both the close button and the toolbar button remember it.
- **Close with the keyboard.** When a user activates the panel's close button with the keyboard, Firefox tries to return focus to the control that opened it.

## Resizing and position

Drag the splitter between the panel and the web page to resize the panel. The panel splitter also supports the Left and Right arrow keys when focused. The launcher has a separate splitter; a hidden launcher has no splitter to drag.

With vertical tabs, dragging the launcher wider expands it. Dragging it back past its minimum expanded width normally collapses it; in `hide-sidebar` it hides the launcher instead. In `expand-on-hover`, hover expansion pauses while dragging and resumes afterward.

Moving the sidebar moves the launcher, the panel, and their splitters together. The position preference is relative to the window's reading direction: the "start" side is left in a LTR interface and right in a RTL interface.

## Fullscreen and popup windows

Fullscreen can temporarily override the visibility shown in the table. When a web page enters fullscreen, the launcher is hidden and returns to its previous state on exit. In browser fullscreen with toolbar auto-hide, the launcher hides when the toolbar hides, but a panel can remain visible. Popup windows without normal browser chrome don't show the sidebar; the toolbar command and Sidebar menu entries don't open it there.
