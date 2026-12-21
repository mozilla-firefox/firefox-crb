/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { html } from "chrome://global/content/vendor/lit.all.mjs";
import "chrome://browser/content/aiwindow/components/chat-assistant-error.mjs";

export default {
  title: "Domain-specific UI Widgets/AI Window/Chat Assistant Error",
  component: "chat-assistant-error",
  argTypes: {
    error: {
      control: "object",
    },
    actionButton: {
      control: "object",
    },
    errorText: {
      control: "object",
    },
  },
  parameters: {
    fluent: `
smartwindow-assistant-error-generic-header = Something went wrong. Please try again.
smartwindow-assistant-error-budget-header = You’ve reached today’s chat limit.
smartwindow-assistant-error-budget-body = You can still browse in this window. Chat will be available again after midnight ET.
smartwindow-assistant-error-rate-limit-header = Give it a moment
smartwindow-assistant-error-rate-limit-body = Smart Window is handling a lot of requests right now.
smartwindow-assistant-error-rate-limit-countdown = Trying again in { $seconds } seconds.
smartwindow-assistant-error-guest-pool-header = Try again in about an hour
smartwindow-assistant-error-guest-pool-body = A lot of people are using Smart Window right now. You can wait, or sign in with a Mozilla account to keep going now.
smartwindow-assistant-error-guest-budget-header = You’ve reached today’s limit for chat
smartwindow-assistant-error-guest-budget-body =
    { $day ->
        [today] It resets at { DATETIME($resetTime, hour: "numeric", minute: "numeric") } today. Sign in with a Mozilla account to keep using it now.
       *[tomorrow] It resets at { DATETIME($resetTime, hour: "numeric", minute: "numeric") } tomorrow. Sign in with a Mozilla account to keep using it now.
    }
smartwindow-assistant-error-max-length-header = It’s time to start a new chat. This one’s reached its length limit.
smartwindow-retry-btn = Try Again
smartwindow-clear-btn = New chat
smartwindow-signin-btn = Sign in
    `,
  },
};

const Template = ({ error, errorText, actionButton }) => html`
  <chat-assistant-error
    .error=${error}
    .errorText=${errorText}
    .actionButton=${actionButton}
  ></chat-assistant-error>
`;

export const Default = Template.bind({});
Default.args = {
  error: {
    error: "generic error message that is not a number",
  },
  errorText: {
    header: "smartwindow-assistant-error-generic-header",
  },
  actionButton: {
    label: "smartwindow-retry-btn",
  },
};

export const Budget = Template.bind({});
Budget.args = {
  error: {
    error: 1,
  },
  errorText: {
    header: "smartwindow-assistant-error-budget-header",
    body: "smartwindow-assistant-error-budget-body",
  },
};

export const RateLimit = Template.bind({});
RateLimit.args = {
  error: {
    error: 2,
  },
};

export const GuestPool = Template.bind({});
GuestPool.args = {
  error: {
    error: 11,
    isGuest: true,
  },
};

export const GuestBudget = Template.bind({});
GuestBudget.args = {
  error: {
    error: 1,
    isGuest: true,
    resetTime: Date.now() + 23 * 60 * 60 * 1000,
  },
};

export const MaxLength = Template.bind({});
MaxLength.args = {
  error: {
    error: 3,
  },
  errorText: {
    header: "smartwindow-assistant-error-max-length-header",
  },
  actionButton: {
    label: "smartwindow-clear-btn",
  },
};
