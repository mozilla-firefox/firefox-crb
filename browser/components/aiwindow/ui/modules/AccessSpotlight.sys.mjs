/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { GuestRefusals } from "moz-src:///browser/components/aiwindow/models/auth/GuestAuthProviderImpl.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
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

const GUEST_CAP_MESSAGE = {
  id: "AI_WINDOW_GUEST_CAP_MODAL",
  template: "spotlight",
  content: {
    template: "multistage",
    id: "AI_WINDOW_GUEST_CAP_MODAL",
    modal: "window",
    screens: [
      {
        id: "AI_WINDOW_GUEST_CAP_MODAL",
        content: {
          screen_style: {
            width: "600px",
          },
          logo: {
            imageURL:
              "chrome://browser/content/aiwindow/assets/kit-keyhole.svg",
            width: "180px",
            height: "180px",
          },
          title: {
            fontSize: "26px",
            string_id: "smartwindow-guest-cap-title",
          },
          subtitle: {
            fontSize: "15px",
            string_id: "smartwindow-guest-cap-body",
          },
          additional_button: {
            label: {
              string_id: "smartwindow-access-error-sign-in",
              paddingBlock: "4px",
            },
            style: "primary",
            flow: "row",
            action: SIGN_IN_ACTION,
          },
          primary_button: {
            label: {
              string_id: "smartwindow-access-error-not-now",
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
   * Shows the Spotlight modal for why the guest sign-in failed: the guest cap
   * modal when MLPA has as many guests as it allows, otherwise the temporarily
   * unavailable modal.
   *
   * @param {Browser} browser
   * @param {?string} refusal A refusal from GuestRefusals, or null
   * @returns {Promise<boolean>} See showUnavailable
   */
  showAccessError(browser, refusal) {
    if (refusal !== GuestRefusals.MAX_GUESTS) {
      return this.showUnavailable(browser);
    }
    return lazy.Spotlight.showSpotlightDialog(browser, GUEST_CAP_MESSAGE);
  },
};
