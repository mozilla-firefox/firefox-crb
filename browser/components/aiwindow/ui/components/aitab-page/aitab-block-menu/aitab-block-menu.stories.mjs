/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { html } from "chrome://global/content/vendor/lit.all.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/aitab-block-menu.mjs";

export default {
  title: "Domain-specific UI Widgets/AI Window/AI Tab Block Menu",
  component: "aitab-block-menu",
  argTypes: {
    blockTitle: { control: { type: "text" } },
    first: { control: { type: "boolean" } },
    last: { control: { type: "boolean" } },
    disabled: { control: { type: "boolean" } },
  },
  parameters: {
    fluent: `
aitab-block-menu =
    .aria-label = Edit { $title }
aitab-block-menu-untitled =
    .aria-label = Edit block
aitab-block-menu-ask =
    .aria-label = Ask
    .title = Ask
aitab-block-menu-move-up =
    .aria-label = Move up
    .title = Move up
aitab-block-menu-move-down =
    .aria-label = Move down
    .title = Move down
aitab-block-menu-delete =
    .aria-label = Delete
    .title = Delete
    `,
  },
};

const Template = ({ blockTitle, first, last, disabled }) => html`
  <aitab-block-menu
    .blockTitle=${blockTitle}
    ?first=${first}
    ?last=${last}
    ?disabled=${disabled}
  ></aitab-block-menu>
`;

export const Default = Template.bind({});
Default.args = {
  blockTitle: "Highlights",
  first: false,
  last: false,
  disabled: false,
};

export const FirstBlock = Template.bind({});
FirstBlock.args = { ...Default.args, first: true };

export const LastBlock = Template.bind({});
LastBlock.args = { ...Default.args, last: true };

export const Disabled = Template.bind({});
Disabled.args = { ...Default.args, disabled: true };
