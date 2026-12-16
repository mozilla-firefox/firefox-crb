# MenuMessage

MenuMessage displays a contextual call-to-action card inside Firefox's panel menus: the App Menu (hamburger), the PXI Menu (Firefox Accounts avatar panel) and the VPN panel.

![MenuMessage in the PXI Menu](./menu-message.png)

## Surfaces

| Surface | `testingTriggerContext` | Supported `messageType` |
|---------|------------------------|------------------------|
| App Menu | `app_menu` | `fxa_cta`, `default_cta` |
| PXI Menu | `pxi_menu` | `fxa_cta` only |
| VPN panel | `ipprotection_panel` | `ipprotection_panel` only |

## Message Types

- **`fxa_cta`**: Firefox Accounts sign-in prompt. Hidden for signed-in users unless `allowWhenSignedIn: true`. Available in both the App Menu and PXI Menu.
- **`default_cta`**: General CTA. App Menu only. Always shown regardless of sign-in state.
- **`ipprotection_panel`**: Message shown in the VPN panel when it opens. Use `panelSlot` to choose where it appears.

## VPN Panel Slots

`ipprotection_panel` messages are shown in one of the following positions, set with `panelSlot`:

- **`top`** (default): At the top of the panel.
- **`above-bandwidth`**: Directly above the bandwidth usage.
- **`below-bandwidth`**: Directly below the bandwidth usage.

The `menuOpened` trigger is sent with the `ipprotection_panel` source whenever the slots become available: when the panel opens in its main view, or when it switches to it from the sign in, error or paused states. Clicking the primary button closes the panel.

## Display Options

These optional properties work in every menu. Each menu shows one message at a time. By default, a newly triggered message replaces the current one, and every time the menu shows a message records an impression.

- **`keepUntilHigherPriority`**: While shown, the message is only replaced by a message with a higher `priority`. Messages that don't replace it aren't shown and don't record an impression, so they can show the next time they're triggered.
- **`reshowUntilDismissed`**: The message is shown again each time its menu opens, before the `menuOpened` trigger is sent, without checking frequency caps. This lets it keep showing while a group frequency cap stops other messages in the group from appearing. It's only shown again while it matches its targeting, and stops once it's closed, expires, is blocked or is replaced.
- **`countFirstImpressionOnly`**: Only the first time the message is shown records an impression. Showing it again when the menu reopens doesn't count toward frequency caps.
- **`expiresAfterSeconds`**: The message is removed and blocked this many seconds after it was first shown, even if it's never closed.

A message that sets `keepUntilHigherPriority` or `reshowUntilDismissed` isn't rebuilt when it's triggered again while shown.

To stop a message from coming back once it's closed, set `closeAction` to `BLOCK_MESSAGE` with the message's id.

## Layouts

![MenuMessage Column Bottom Layout](./menu-message-bottom-layout.png)
- **`column`** (default): Illustration above text with a button stack below. Set `imagePosition: "bottom"` to render the illustration full-bleed at the bottom of the card instead.
![MenuMessage Row Layout](./menu-message.png)
- **`row`**: Text on the left, button and illustration on the right.
![MenuMessage Simple Layout](./menu-message-simple-layout.png)
- **`simple`**: Single row with primary text and button only — no image, secondary text or close button. Since there's no close button, `primaryActionText` is required for this layout. In every other layout it is optional, and the primary button is omitted if it isn't set.
![MenuMessage Split Layout](./menu-message-split-layout.png)
- **`split`**: Two-column layout (illustration and copy). Use `imagePosition` `"start"` or `"end"` to swap which side the illustration sits on and `"bottom"` to have it aligned block-end. Default is `"end"`. Use `imagePaddingInline` to add padding in pixels on both sides of the illustration.
- **`message-bar`**: Renders the message as a `moz-message-bar`, with `primaryText` as its heading, `secondaryText` as its message and the primary button, if any, in its actions. Set `messageBarType` to `"info"`, `"warning"`, `"success"` or `"error"` to pick its icon and colors. Default is `"info"`. Dismissing it runs the `closeAction`. Image, logo and offset options don't apply, since the message bar shows its own icon.

## Background Color

Messages use `--background-color-information` as their background by default. Set `backgroundColor` to any CSS color, such as `"transparent"`, to override it.

## Testing Menu Messages
Previewing the layout options and configurations can be done through `./mach storybook` or through `about:asrouter`, as seen below. See the [MenuMessage Schema](https://searchfox.org/mozilla-central/source/browser/components/asrouter/content-src/templates/OnboardingMessage/MenuMessage.schema.json) for the available configuration options.

### Using ASRouter devtools:
1. Set `browser.newtabpage.activity-stream.asrouter.devtoolsEnabled` to `true` in `about:config`
2. Go to `about:asrouter`
3. Select `panel` as the provider and find messages with `"template": "menu_message"`
4. Click **Show** — the `testingTriggerContext` field on the message determines which menu surface is simulated (`app_menu` or `fxa_cta`).
5. Paste custom JSON in the text area and click **Modify** to preview changes

### Example JSON

```json
{
    "id": "EXAMPLE_PXI_MENU_SPLIT_LAYOUT",
    "template": "menu_message",
    "content": {
        "layout": "split",
        "messageType": "fxa_cta",
        "primaryText": {
            "string_id": "fxa-menu-message-sync-devices-primary-text"
        },
        "secondaryText": {
            "string_id": "fxa-menu-message-sync-devices-secondary-text2"
        },
        "primaryActionText": {
            "string_id": "fxa-menu-message-sign-in-button"
        },
        "imageURL": "chrome://browser/content/asrouter/assets/kit-peek.svg",
        "imageVerticalBottomOffset": -8,
        "imagePosition": "bottom",
        "imageWidth": 95,
        "primaryAction": {
            "type": "FXA_SIGNIN_FLOW",
            "data": {
                "where": "tab",
                "autoClose": false
            }
        },
        "closeAction": {
            "type": "BLOCK_MESSAGE",
            "data": {
                "id": "EXAMPLE_PXI_MENU_SPLIT_LAYOUT"
            }
        }
    },
    "trigger": {
        "id": "menuOpened"
    },
    "testingTriggerContext": "pxi_menu",
    "groups": [],
}
```

## Schema

[MenuMessage.schema.json](https://searchfox.org/mozilla-central/source/browser/components/asrouter/content-src/templates/OnboardingMessage/MenuMessage.schema.json)

## Related Docs

- {doc}`Targeting attributes </browser/components/asrouter/docs/targeting-attributes>`
- {doc}`Triggers </toolkit/components/messaging-system/docs/TriggerActionSchemas/index>`
- {doc}`Special Message Actions </toolkit/components/messaging-system/docs/SpecialMessageActionSchemas/index>`
