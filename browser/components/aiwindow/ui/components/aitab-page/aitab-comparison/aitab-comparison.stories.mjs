/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { html } from "chrome://global/content/vendor/lit.all.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/aitab-comparison.mjs";

export default {
  title: "Domain-specific UI Widgets/AI Window/AITab Comparison",
  component: "aitab-comparison",
};

export const Default = ({ heading, description, columns, rows }) => html`
  <aitab-comparison
    .heading=${heading}
    .description=${description}
    .columns=${columns}
    .rows=${rows}
  ></aitab-comparison>
`;

Default.args = {
  heading: "Compare laptops",
  description: "Two laptops with different screen sizes",
  columns: [
    { key: "price", label: "Price", type: "currency", currency: "USD" },
    { key: "weight", label: "Weight", type: "number", suffix: " kg" },
  ],
  rows: [
    {
      title: "Lark Air",
      eyebrow: "13-inch",
      image: {
        src: "chrome://browser/content/aiwindow/assets/kit-meditating.svg",
      },
      href: "https://lark.example/air",
      price: 899,
      weight: 1.2,
    },
    {
      title: "Lark Pro",
      eyebrow: "15-inch",
      image: {
        src: "chrome://browser/content/aiwindow/assets/aitab-error-kit.svg",
      },
      href: "https://lark.example/pro",
      price: 1199,
      weight: 1.6,
    },
  ],
};
