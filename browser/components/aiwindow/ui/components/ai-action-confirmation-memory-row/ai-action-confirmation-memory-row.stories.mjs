/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { html } from "chrome://global/content/vendor/lit.all.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/ai-action-confirmation-memory-row.mjs";

export default {
  title:
    "Domain-specific UI Widgets/AI Window/AI Action Confirmation Memory Row",
  component: "ai-action-confirmation-memory-row",
  parameters: {
    fluent: `
smartwindow-nl-memory-row-edit-button =
    .aria-label = Edit this memory
    .tooltiptext = Edit this memory
smartwindow-nl-memory-row-delete-button =
    .aria-label = Delete this memory
    .tooltiptext = Delete this memory
smartwindow-nl-memory-row-input =
    .aria-label = Memory text
  `,
  },
  argTypes: {
    memory: { control: "object" },
    isEditing: { control: "boolean" },
  },
};

const Template = ({ memory, isEditing }) => html`
  <div style="max-width: 320px;">
    <ai-action-confirmation-memory-row
      .memory=${memory}
      .isEditing=${isEditing}
    ></ai-action-confirmation-memory-row>
  </div>
`;

export const Default = Template.bind({});
Default.args = {
  memory: {
    id: "memory-1",
    memorySummary: "you're sewing a quilt for your sister",
  },
  isEditing: false,
};

export const LongSummary = Template.bind({});
LongSummary.args = {
  memory: {
    id: "memory-2",
    memorySummary:
      "you're sewing a quilt for your sister's birthday in March and want to finish the top before the end of January",
  },
  isEditing: false,
};

export const Editing = Template.bind({});
Editing.args = {
  memory: {
    id: "memory-3",
    memorySummary: "you're sewing a quilt for your sister",
  },
  isEditing: true,
};
