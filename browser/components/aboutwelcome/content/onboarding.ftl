# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

### This file is not in a locales directory to prevent it from
### being translated as the feature is still in heavy development
### and strings are likely to change often.

## AMO (Introduce Add-ons) onboarding screen strings

amo-screen-title = Personalize your { -brand-short-name }
amo-screen-subtitle = Add-ons are tiny apps that run in { -brand-short-name } and level up the way you browse — from ultimate privacy and safety to changing how { -brand-short-name } looks and behaves.
amo-screen-primary-cta = Explore staff-recommended add-ons

# Button label for the experimental return to about:welcome toolbar button
browser-aboutwelcome-button =
    .label = Finish setup
    .tooltiptext = Finish setting up { -brand-short-name }.

## Smart Window Terms of Use Spotlight for signed-out users

smartwindow-guest-tou-title = Before you start
smartwindow-guest-tou-intro = { -smart-window-brand-name } uses AI to answer your questions and, if you choose, it can learn from your browsing and chats for a more tailored experience. Your data is never used to train AI models.
smartwindow-guest-tou-body = By continuing, you agree to its <a data-l10n-name="terms_of_use">Terms of Use</a> and <a data-l10n-name="privacy_notice">Privacy Notice</a>.
smartwindow-guest-tou-accept = Agree and continue
smartwindow-guest-tou-not-now = Not now

## Shown when signing in as a guest fails, for example because the server is down

smartwindow-guest-unavailable-title = { -smart-window-brand-name } is temporarily unavailable
smartwindow-guest-unavailable-body = Please try again later or <a data-l10n-name="sign_in">sign in</a> to use { -smart-window-brand-name }.
smartwindow-guest-unavailable-ok = OK

## Shown when a request is refused because of a limit

smartwindow-guests-disabled-title = AI features are temporarily unavailable
smartwindow-guests-disabled-body = You can keep browsing. Sign in with a { -vendor-short-name } account to keep using them, or try again later.
smartwindow-guest-cap-title = Sign in to use { -smart-window-brand-name }
smartwindow-guest-cap-body = { -smart-window-brand-name } is at capacity for people without an account. Sign in or create a { -vendor-short-name } account to start using it.
smartwindow-guest-pool-title = Try again in about an hour
smartwindow-guest-pool-body = A lot of people are using { -smart-window-brand-name } right now. Try later or sign in with a { -vendor-short-name } account to keep going now.
# Variables:
#   $feature (String) - The feature whose daily limit was reached. Only "chat" for now.
smartwindow-daily-limit-title =
    { $feature ->
       *[chat] You’ve reached today’s limit for chat
    }
# Variables:
#   $resetTime (Date) - When the daily limit resets, in the user’s time zone
smartwindow-daily-limit-body = It resets at { DATETIME($resetTime, hour: "numeric", minute: "numeric") }. Sign in with a { -vendor-short-name } account to keep using it now.
# Variables:
#   $resetTime (Date) - When the daily limit resets, in the user’s time zone
smartwindow-daily-limit-signed-in-body = It resets at { DATETIME($resetTime, hour: "numeric", minute: "numeric") }.
smartwindow-rate-limit-title = Give it a moment
smartwindow-rate-limit-body = Try again in a minute.
smartwindow-access-error-sign-in = Sign in
smartwindow-access-error-not-now = Not now
smartwindow-access-error-try-later = Try later
smartwindow-access-error-try-again = Try again
