# Vertical Tabs

Vertical tabs are the browser's existing tab strip displayed in the sidebar launcher instead of in the horizontal tabs toolbar. Switching orientation moves the strip; it doesn't open another panel or create a second set of tabs. The **Open Tabs** sidebar tool is a separate panel.

## Switching orientation

1. Selecting **Vertical tabs** in Customize Sidebar sets `sidebar.verticalTabs`. Turning on vertical tabs also enables the redesigned sidebar if needed.
2. {searchfox}`CustomizableUI <browser/components/customizableui/CustomizableUI.sys.mjs>` moves the `tabbrowser-tabs` widget from `TabsToolbar` to the `vertical-tabs` area. That area is slotted into the launcher in {searchfox}`browser-box.inc.xhtml <browser/base/content/browser-box.inc.xhtml>`. CustomizableUI also manages the toolbar placements for switching back.
3. When CustomizableUI notifies observers of `tabstrip-orientation-change`, {searchfox}`SidebarController <browser/components/sidebar/browser-sidebar.js>` applies the new orientation to the strip and its scrollbox. It also updates the launcher's controls and clears the expanded state when returning to horizontal tabs.

Visibility modes are specific to an orientation. If the current mode is not available after switching, Firefox picks a mode that works with the new orientation. See [Sidebar Behavior](sidebar-behavior.md#visibility-modes) for the available modes.

## Launcher layout and scrolling

Collapsing the launcher leaves the tab strip visible in a narrow rail; expanding it gives the same tabs room for their titles. Hiding the launcher, as **Hide tabs and sidebar** does, hides the tab strip instead of moving it back to the toolbar.

Pinned tabs occupy a separate area above the unpinned tab list. Sidebar handles resizing that area and remembers separate heights for the expanded and collapsed states. It limits the displayed height to the space necessary for pinned tabs, without overwriting the saved height. Pinning and unpinning tabs is handled by Tabbed Browser.

When the unpinned list runs out of room, it scrolls vertically. The vertical **New Tab** button stays available even when tabs overflow. Tab overflow in {searchfox}`tabs.mjs <browser/components/tabbrowser/content/tabs.mjs>` is distinct from launcher tool overflow: the tool overflow menu in {searchfox}`sidebar-main.mjs <browser/components/sidebar/sidebar-main.mjs>` is for tool and extension buttons, not browser tabs.

## Tab groups and drag and drop

Tabbed Browser owns tab order, pinning, tab groups, and drag and drop in both orientations. For example, dropping an unpinned tab into the pinned area can pin it, and dragging a pinned tab back into the unpinned list can unpin it. Those drops are handled by {searchfox}`drag-and-drop.mjs <browser/components/tabbrowser/content/drag-and-drop.mjs>`, not by the sidebar launcher.

The launcher still affects the space available to tabs and groups. In **Expand sidebar on hover**, hover tracking pauses during a tab drag and resumes when the drag ends so the launcher doesn't resize in response to the pointer during the drag. For group semantics and events, see [Tab groups](/browser/components/tabbrowser/docs/tab-events.md#tab-groups).

## Restoring a window

Tab orientation comes from the profile preference. A restored window gets its tabs, including which are pinned, from SessionStore; the sidebar snapshot restores per-window details such as launcher width and whether it was expanded. These are separate from the toolbar placements maintained by CustomizableUI. See [State Management](state-management.md) for how the sidebar snapshot is selected and applied.
