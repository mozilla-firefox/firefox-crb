/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { html } from "chrome://global/content/vendor/lit.all.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/aitab-header.mjs";
import { withHeadingFont } from "../aitab-story-font.mjs";

export default {
  title: "Domain-specific UI Widgets/AI Window/AI Tab Header",
  component: "aitab-header",
  decorators: [withHeadingFont],
  argTypes: {
    createdAt: { control: { type: "text" } },
    title: { control: { type: "text" } },
    refreshing: { control: { type: "boolean" } },
    canEdit: { control: { type: "boolean" } },
    editing: { control: { type: "boolean" } },
    applying: { control: { type: "boolean" } },
    pendingRequests: { control: { type: "number" } },
  },
  parameters: {
    fluent: `
smart-window-context-chips-tag-count = { $tags ->
    [one] { $tags } Tag
   *[other] { $tags } Tags
}
aitab-page-refresh-sources =
    .label = Refresh sources
aitab-page-refreshing-sources =
    .label = Refreshing sources
aitab-page-delete =
    .aria-label = Delete page
    .title = Delete page
aitab-page-delete-dialog-title = Delete this [Smart Page]?
aitab-page-delete-dialog-message = This generated page will be removed. The sources it was built from aren't affected.
aitab-page-delete-dialog-cancel =
    .label = Cancel
aitab-page-delete-dialog-confirm =
    .label = Delete
aitab-page-edit =
    .label = Edit page
aitab-page-edit-compact =
    .aria-label = Edit page
    .title = Edit page
aitab-page-edit-cancel =
    .label = Cancel
aitab-page-edit-save =
    .label = Save
aitab-page-edit-apply =
    .label =
        { $count ->
            [one] Apply { $count } change
           *[other] Apply { $count } changes
        }
aitab-page-edit-title =
    .aria-label = Page title
    `,
  },
};

const REFERENCES = [
  {
    title: "energy.gov",
    href: "https://energy.gov",
    favicon: "chrome://branding/content/about-logo.svg",
  },
  {
    title: "NEEP",
    href: "https://neep.org",
    favicon: "chrome://branding/content/icon16.png",
  },
  {
    title: "r/heatpumps",
    href: "https://reddit.com/r/heatpumps",
    favicon: "chrome://global/skin/icons/defaultFavicon.svg",
  },
  {
    title: "Yelp",
    href: "https://yelp.com",
    favicon: "chrome://branding/content/about-logo.svg",
  },
];

const Template = ({
  createdAt,
  title,
  references,
  refreshing,
  canEdit,
  editing,
  applying,
  pendingRequests,
}) => html`
  <aitab-header
    .createdAt=${createdAt}
    .title=${title}
    .references=${references}
    ?refreshing=${refreshing}
    .canEdit=${canEdit}
    .editing=${editing}
    .applying=${applying}
    .pendingRequests=${pendingRequests}
  ></aitab-header>
`;

export const Default = Template.bind({});
Default.args = {
  createdAt: "Created today",
  title: "Three days in Kanazawa",
  references: REFERENCES,
  refreshing: false,
  canEdit: true,
  editing: false,
  applying: false,
  pendingRequests: 0,
};

export const Editing = Template.bind({});
Editing.args = { ...Default.args, editing: true };

export const EditingWithRequests = Template.bind({});
EditingWithRequests.args = { ...Editing.args, pendingRequests: 2 };

export const ApplyingEdits = Template.bind({});
ApplyingEdits.args = { ...EditingWithRequests.args, applying: true };

export const Refreshing = Template.bind({});
Refreshing.args = { ...Default.args, refreshing: true };

export const CreatedEarlier = Template.bind({});
CreatedEarlier.args = { ...Default.args, createdAt: "Created Jul 31" };

export const NoReferences = Template.bind({});
NoReferences.args = {
  createdAt: "Created today",
  title: "Heat Pump for a 1940s House",
  references: [],
  refreshing: false,
};

export const HeadingOnly = Template.bind({});
HeadingOnly.args = {
  createdAt: "",
  title: "Places to Stay on Niijima",
  references: [],
  refreshing: false,
};
