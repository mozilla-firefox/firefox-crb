/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { GuestRefusals } from "moz-src:///browser/components/aiwindow/models/auth/GuestAuthProviderImpl.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  AuthProvider:
    "moz-src:///browser/components/aiwindow/models/AuthProvider.sys.mjs",
  Spotlight: "resource:///modules/asrouter/Spotlight.sys.mjs",
  TelemetryReportingPolicy:
    "resource://gre/modules/TelemetryReportingPolicy.sys.mjs",
  bypassFirefoxToU: { pref: "termsofuse.bypassNotification", default: false },
  currentFirefoxToUVersion: { pref: "termsofuse.currentVersion", default: 4 },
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

/**
 * @param {string} url
 * @returns {object} The action of a link that opens url.
 */
function openLink(url) {
  return {
    action: { type: "OPEN_URL", data: { where: "chromeless", args: url } },
  };
}

/**
 * Builds the modal that asks for the Firefox Terms of Use, and for the Smart
 * Window Terms of Use too if the user hasn't accepted them yet. Accepting
 * records the terms the modal asks for.
 *
 * @param {boolean} includeSmartWindowTerms
 * @returns {object} The Spotlight message
 */
function firefoxTermsOfUseMessage(includeSmartWindowTerms) {
  const links = {
    firefox_terms_of_use: openLink(
      "https://www.mozilla.org/about/legal/terms/firefox/"
    ),
    firefox_privacy_notice: openLink(
      "https://www.mozilla.org/privacy/firefox/"
    ),
    ...(includeSmartWindowTerms && {
      terms_of_use: openLink(
        "https://www.mozilla.org/about/legal/terms/smart-window/"
      ),
      privacy_notice: openLink("https://www.mozilla.org/privacy/smart-window/"),
    }),
  };
  const acceptActions = [
    {
      type: "SET_PREF",
      data: {
        pref: {
          name: "termsofuse.acceptedVersion",
          value: lazy.currentFirefoxToUVersion,
        },
      },
    },
    {
      type: "SET_PREF",
      data: {
        pref: {
          name: "termsofuse.acceptedDate",
          value: { timestamp: "true" },
        },
      },
    },
  ];
  if (includeSmartWindowTerms) {
    acceptActions.push({ type: "ACCEPT_SMARTWINDOW_TOU" });
  }
  const text = string_id => ({
    string_id,
    fontSize: "15px",
    marginBlock: "0 16px",
    marginInline: "32px",
  });

  return {
    id: "AI_WINDOW_FIREFOX_TOU_MODAL",
    template: "spotlight",
    content: {
      template: "multistage",
      id: "AI_WINDOW_FIREFOX_TOU_MODAL",
      modal: "window",
      screens: [
        {
          id: "AI_WINDOW_FIREFOX_TOU_MODAL",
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
              string_id: "smartwindow-firefox-tou-title",
            },
            above_button_content: [
              {
                type: "text",
                text: text(
                  includeSmartWindowTerms
                    ? "smartwindow-firefox-tou-body"
                    : "smartwindow-firefox-tou-firefox-only-body"
                ),
                link_keys: Object.keys(links),
              },
              {
                type: "text",
                text: {
                  ...text("smartwindow-firefox-tou-review"),
                  marginBlock: "0 24px",
                },
                link_keys: ["learn_more"],
              },
            ],
            ...links,
            learn_more: openLink(
              "https://support.mozilla.org/kb/firefox-terms-of-use-faq"
            ),
            additional_button: {
              label: {
                string_id: "smartwindow-guest-tou-accept",
                paddingBlock: "4px",
              },
              style: "primary",
              flow: "row",
              action: {
                type: "MULTI_ACTION",
                navigate: true,
                data: { actions: acceptActions },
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
}

/**
 * Builds a Spotlight modal with an illustration that offers to sign in.
 *
 * @param {string} id The Spotlight message ID
 * @param {string} imageURL The chrome:// URL of the illustration
 * @param {string} titleId Fluent ID of the title
 * @param {string} bodyId Fluent ID of the body
 * @returns {object} The Spotlight message
 */
function signInMessage(id, imageURL, titleId, bodyId) {
  return {
    id,
    template: "spotlight",
    content: {
      template: "multistage",
      id,
      modal: "window",
      screens: [
        {
          id,
          content: {
            screen_style: {
              width: "600px",
            },
            logo: {
              imageURL,
              width: "180px",
              height: "180px",
            },
            title: {
              fontSize: "26px",
              string_id: titleId,
            },
            subtitle: {
              fontSize: "15px",
              string_id: bodyId,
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
}

const GUEST_UNAVAILABLE_MESSAGE = signInMessage(
  "AI_WINDOW_GUEST_UNAVAILABLE_MODAL",
  "chrome://browser/content/aiwindow/assets/kit-sleep-inactive.svg",
  "smartwindow-unavailable-title",
  "smartwindow-unavailable-body"
);

const GUEST_CAP_MESSAGE = signInMessage(
  "AI_WINDOW_GUEST_CAP_MODAL",
  "chrome://browser/content/aiwindow/assets/kit-keyhole.svg",
  "smartwindow-guest-cap-title",
  "smartwindow-guest-cap-body"
);

export const AccessSpotlight = {
  /**
   * Whether the user still has to accept the Firefox Terms of Use.
   *
   * @returns {boolean}
   */
  get needsFirefoxTermsOfUse() {
    return (
      !lazy.bypassFirefoxToU &&
      !lazy.TelemetryReportingPolicy.userHasAcceptedTOU()
    );
  },

  /**
   * Whether the user still has to accept the Smart Window or the Firefox Terms
   * of Use before using Smart Window.
   *
   * @returns {boolean}
   */
  get needsTermsOfUse() {
    return !lazy.AuthProvider.hasToUConsent || this.needsFirefoxTermsOfUse;
  },

  /**
   * Shows the Terms of Use Spotlight modal: the Smart Window one, or the
   * Firefox one when the user hasn't accepted the Firefox Terms of Use, which
   * also asks for the Smart Window Terms of Use if they are missing too.
   *
   * @param {Browser} browser
   * @returns {Promise<boolean>} Whether the user accepted
   */
  async showTermsOfUse(browser) {
    const needsSmartWindowTerms = !lazy.AuthProvider.hasToUConsent;
    const needsFirefoxTerms = this.needsFirefoxTermsOfUse;
    const message = needsFirefoxTerms
      ? firefoxTermsOfUseMessage(needsSmartWindowTerms)
      : TOU_GUEST_MESSAGE;
    let accepted = false;
    const observer = () => {
      accepted = true;
    };
    Services.obs.addObserver(observer, ACCEPTED_TOPIC);
    try {
      await lazy.Spotlight.showSpotlightDialog(browser, message);
    } finally {
      Services.obs.removeObserver(observer, ACCEPTED_TOPIC);
    }
    if (needsFirefoxTerms && !needsSmartWindowTerms) {
      return !this.needsFirefoxTermsOfUse;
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
