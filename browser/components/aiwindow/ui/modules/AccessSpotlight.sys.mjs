/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { AccessErrors } from "moz-src:///browser/components/aiwindow/models/AccessService.sys.mjs";
import { GuestRefusals } from "moz-src:///browser/components/aiwindow/models/auth/GuestAuthProviderImpl.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  AuthProvider:
    "moz-src:///browser/components/aiwindow/models/AuthProvider.sys.mjs",
  Spotlight: "resource:///modules/asrouter/Spotlight.sys.mjs",
});

const ACCEPTED_TOPIC = "smartwindow-tou-accepted";

const SIGN_IN_ACTION = {
  type: "MULTI_ACTION",
  data: {
    orderedExecution: true,
    actions: [
      {
        type: "FXA_SIGNIN_FLOW",
        data: {
          entrypoint: "smartwindow",
          extraParams: {
            service: "smartwindow",
          },
        },
      },
      {
        type: "FXA_AIWINDOW_SIGNIN_FLOW",
        requiresPrevious: true,
      },
    ],
  },
  dismiss: true,
};

const TOU_GUEST_MESSAGE = {
  id: "AI_WINDOW_TOU_GUEST_MODAL",
  template: "spotlight",
  content: {
    template: "multistage",
    id: "AI_WINDOW_TOU_GUEST_MODAL",
    modal: "window",
    screens: [
      {
        id: "AI_WINDOW_TOU_GUEST_MODAL",
        content: {
          screen_style: {
            width: "559px",
          },
          logo: {
            imageURL:
              "chrome://browser/content/aiwindow/assets/kit-walk-screen.svg",
            height: "167px",
            width: "280px",
          },
          title: {
            fontSize: "26px",
            string_id: "smartwindow-guest-tou-title",
          },
          subtitle: {
            fontSize: "15px",
            string_id: "smartwindow-guest-tou-intro",
          },
          above_button_content: [
            {
              type: "text",
              text: {
                string_id: "smartwindow-guest-tou-body",
                fontSize: "15px",
                marginBlock: "0 24px",
                marginInline: "32px",
              },
              link_keys: ["terms_of_use", "privacy_notice"],
            },
          ],
          terms_of_use: {
            action: {
              type: "OPEN_URL",
              data: {
                where: "chromeless",
                args: "https://www.mozilla.org/about/legal/terms/smart-window/",
              },
            },
          },
          privacy_notice: {
            action: {
              type: "OPEN_URL",
              data: {
                where: "chromeless",
                args: "https://www.mozilla.org/privacy/smart-window/",
              },
            },
          },
          additional_button: {
            label: {
              string_id: "smartwindow-guest-tou-accept",
              paddingBlock: "4px",
            },
            style: "primary",
            flow: "row",
            action: {
              type: "ACCEPT_SMARTWINDOW_TOU",
              navigate: true,
            },
          },
          primary_button: {
            label: {
              string_id: "smartwindow-guest-tou-not-now",
              paddingBlock: "4px",
            },
            style: "secondary",
            flow: "row",
            action: {
              dismiss: true,
            },
          },
          dismiss_button: {
            action: {
              dismiss: true,
            },
          },
        },
      },
    ],
  },
};

const GUEST_UNAVAILABLE_MESSAGE = {
  id: "AI_WINDOW_GUEST_UNAVAILABLE_MODAL",
  template: "spotlight",
  content: {
    template: "multistage",
    id: "AI_WINDOW_GUEST_UNAVAILABLE_MODAL",
    modal: "window",
    screens: [
      {
        id: "AI_WINDOW_GUEST_UNAVAILABLE_MODAL",
        content: {
          screen_style: {
            width: "585px",
          },
          logo: {
            height: "40px",
            width: "40",
          },
          title: {
            fontSize: "24px",
            string_id: "smartwindow-guest-unavailable-title",
          },
          above_button_content: [
            {
              type: "text",
              text: {
                string_id: "smartwindow-guest-unavailable-body",
                fontSize: "13px",
                marginBlock: "10px 20px",
                marginInline: "20px",
              },
              link_keys: ["sign_in"],
              font_styles: "legal",
            },
          ],
          sign_in: {
            action: SIGN_IN_ACTION,
          },
          primary_button: {
            label: {
              string_id: "smartwindow-guest-unavailable-ok",
              paddingBlock: "4px",
            },
            style: "primary",
            action: {
              dismiss: true,
            },
          },
        },
      },
    ],
  },
};

/**
 * @typedef {object} AccessErrorModal
 * @property {string} id The Spotlight message ID
 * @property {{name: string, width: number, height: number}} image The
 *   illustration in the Smart Window assets folder
 * @property {string} titleId Fluent ID of the title
 * @property {string} bodyId Fluent ID of the body shown with a Sign in button
 * @property {string} [signedInBodyId] Body shown to a signed-in user, who gets
 *   no Sign in button. Defaults to bodyId.
 * @property {string} dismissId Label of the button that closes the modal
 * @property {boolean} signIn Whether to offer a user who is not signed in to
 *   sign in
 */

/** @type {Map<string, AccessErrorModal>} */
const ACCESS_ERROR_MODALS = new Map([
  [
    GuestRefusals.GUESTS_DISABLED,
    {
      id: "AI_WINDOW_GUESTS_DISABLED_MODAL",
      image: { name: "kit-plug-error", width: 254, height: 190 },
      titleId: "smartwindow-guests-disabled-title",
      bodyId: "smartwindow-guests-disabled-body",
      dismissId: "smartwindow-access-error-not-now",
      signIn: true,
    },
  ],
  [
    GuestRefusals.MAX_GUESTS,
    {
      id: "AI_WINDOW_GUEST_CAP_MODAL",
      image: { name: "kit-keyhole", width: 180, height: 180 },
      titleId: "smartwindow-guest-cap-title",
      bodyId: "smartwindow-guest-cap-body",
      dismissId: "smartwindow-access-error-not-now",
      signIn: true,
    },
  ],
  [
    AccessErrors.GUEST_POOL_HOURLY_BUDGET,
    {
      id: "AI_WINDOW_GUEST_POOL_MODAL",
      image: { name: "kit-tent", width: 263, height: 150 },
      titleId: "smartwindow-guest-pool-title",
      bodyId: "smartwindow-guest-pool-body",
      dismissId: "smartwindow-access-error-try-later",
      signIn: true,
    },
  ],
  [
    AccessErrors.DAILY_CHAT_BUDGET,
    {
      id: "AI_WINDOW_DAILY_LIMIT_MODAL",
      image: { name: "kit-sleep-lock-chest", width: 180, height: 180 },
      titleId: "smartwindow-daily-limit-title",
      bodyId: "smartwindow-daily-limit-body",
      signedInBodyId: "smartwindow-daily-limit-signed-in-body",
      dismissId: "smartwindow-access-error-not-now",
      signIn: true,
    },
  ],
  [
    AccessErrors.RATE_LIMIT,
    {
      id: "AI_WINDOW_RATE_LIMIT_MODAL",
      image: { name: "kit-cursors", width: 232, height: 200 },
      titleId: "smartwindow-rate-limit-title",
      bodyId: "smartwindow-rate-limit-body",
      dismissId: "smartwindow-access-error-try-again",
      signIn: false,
    },
  ],
]);

/**
 * @returns {number} The time in ms of the next daily budget reset, at 00:20
 *   US Eastern time
 */
function nextDailyReset() {
  const now = Temporal.Now.zonedDateTimeISO("America/New_York");
  let reset = now.startOfDay().add({ minutes: 20 });
  if (Temporal.ZonedDateTime.compare(reset, now) <= 0) {
    reset = reset.add({ days: 1 });
  }
  return reset.epochMilliseconds;
}

/**
 * @param {AccessErrorModal} modal
 * @param {boolean} signedIn
 * @param {object} args Fluent arguments of the title and body
 * @returns {object} The Spotlight message for the modal
 */
function accessErrorMessage(modal, signedIn, args) {
  const signIn = modal.signIn && !signedIn;
  const dismissButton = {
    label: {
      string_id: modal.dismissId,
      paddingBlock: "4px",
    },
    style: signIn ? "secondary" : "primary",
    flow: "row",
    action: {
      dismiss: true,
    },
  };
  const content = {
    screen_style: {
      width: "600px",
    },
    logo: {
      imageURL: `chrome://browser/content/aiwindow/assets/${modal.image.name}.svg`,
      width: `${modal.image.width}px`,
      height: `${modal.image.height}px`,
    },
    title: {
      fontSize: "26px",
      string_id: modal.titleId,
      args,
    },
    subtitle: {
      fontSize: "15px",
      string_id: signIn ? modal.bodyId : (modal.signedInBodyId ?? modal.bodyId),
      args,
    },
    dismiss_button: {
      action: {
        dismiss: true,
      },
    },
    primary_button: dismissButton,
  };
  if (signIn) {
    content.additional_button = {
      label: {
        string_id: "smartwindow-access-error-sign-in",
        paddingBlock: "4px",
      },
      style: "primary",
      flow: "row",
      action: SIGN_IN_ACTION,
    };
  }
  return {
    id: modal.id,
    template: "spotlight",
    content: {
      template: "multistage",
      id: modal.id,
      modal: "window",
      screens: [{ id: modal.id, content }],
    },
  };
}

export const AccessSpotlight = {
  /**
   * Shows the Smart Window Terms of Use Spotlight modal.
   *
   * @param {Browser} browser
   * @returns {Promise<boolean>} Whether the user accepted
   */
  async showTermsOfUse(browser) {
    let accepted = false;
    const observer = () => {
      accepted = true;
    };
    Services.obs.addObserver(observer, ACCEPTED_TOPIC);
    try {
      await lazy.Spotlight.showSpotlightDialog(browser, TOU_GUEST_MESSAGE);
    } finally {
      Services.obs.removeObserver(observer, ACCEPTED_TOPIC);
    }
    return accepted;
  },

  /**
   * Shows a Spotlight modal telling the user that Smart Window is temporarily
   * unavailable, after the guest sign-in failed.
   *
   * @param {Browser} browser
   * @returns {Promise<boolean>} Resolves to true once the modal has been
   *   dismissed, or to false if it could not be shown (e.g. another dialog is
   *   already open or the window is closed).
   */
  showUnavailable(browser) {
    return lazy.Spotlight.showSpotlightDialog(
      browser,
      GUEST_UNAVAILABLE_MESSAGE
    );
  },

  /**
   * Shows the Spotlight modal for why MLPA refused a request. Users who
   * are not signed in are offered to sign in, except for the rate limit. Any
   * other failure shows the temporarily unavailable modal.
   *
   * @param {Browser} browser
   * @param {?string} reason A limit from AccessErrors, a refusal from
   *   GuestRefusals, or null if the failure was neither
   * @param {object} [options]
   * @param {string} [options.feature] The feature whose daily limit was
   *   reached, see smartwindow-daily-limit-title
   * @returns {Promise<boolean>} See showUnavailable
   */
  showAccessError(browser, reason, { feature = "chat" } = {}) {
    const modal = ACCESS_ERROR_MODALS.get(reason);
    if (!modal) {
      return this.showUnavailable(browser);
    }
    const args =
      reason === AccessErrors.DAILY_CHAT_BUDGET
        ? { feature, resetTime: nextDailyReset() }
        : undefined;
    return lazy.Spotlight.showSpotlightDialog(
      browser,
      accessErrorMessage(modal, lazy.AuthProvider.signedIn, args)
    );
  },
};
