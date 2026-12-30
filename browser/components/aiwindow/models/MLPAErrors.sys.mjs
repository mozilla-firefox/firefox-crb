/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The numeric `error` codes in MLPA error response bodies.
 * See https://firefox-ai.github.io/MLPA/
 */
export const MLPAErrors = Object.freeze({
  DAILY_BUDGET_EXCEEDED: 1,
  RATE_LIMITED: 2,
  MAX_USERS_REACHED: 4,
  GUEST_POOL_BUDGET_EXCEEDED: 11,
  GUEST_CAP_REACHED: 12,
  GUESTS_DISABLED: 15,
});

/**
 * MLPA resets daily budgets at midnight US/Eastern, and refuses requests until
 * 00:20 to leave time for its reset job. Streamed errors don't come with
 * Retry-After, so the time is worked out from that schedule.
 *
 * @param {number} [now] In ms since the epoch
 * @returns {number} When the daily budget next resets, in ms since the epoch
 */
export function nextDailyBudgetReset(now = Date.now()) {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });
  // The wall clock time in New York at time, read as if it were UTC.
  const wallClock = time => {
    const parts = Object.fromEntries(
      format.formatToParts(time).map(({ type, value }) => [type, +value])
    );
    return Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );
  };

  const today = new Date(wallClock(now));
  let reset = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate(),
    0,
    20
  );
  if (reset <= wallClock(now)) {
    reset += 24 * 60 * 60 * 1000;
  }
  // Convert the wall clock time back with the New York offset at that time.
  const guess = reset - (wallClock(reset) - reset);
  return reset - (wallClock(guess) - guess);
}

/**
 * @typedef {object} GuestRefusals
 *  Why MLPA refuses guest access, so the user has to sign in to a Mozilla
 *  account instead.
 * @property {string} GUESTS_DISABLED
 *  Guest access is turned off for every guest.
 * @property {string} MAX_GUESTS
 *  MLPA gave out all the guest identities it allows. Only blocks new guests.
 */
export const GuestRefusals = Object.freeze({
  GUESTS_DISABLED: "guests_disabled",
  MAX_GUESTS: "max_guests",
});

/**
 * The limits on guests that Smart Window tells the user about, as recorded by
 * the guest_limit_shown and guest_limit_action events.
 */
export const GuestLimits = Object.freeze({
  GUESTS_DISABLED: GuestRefusals.GUESTS_DISABLED,
  MAX_GUESTS: GuestRefusals.MAX_GUESTS,
  GUEST_POOL_HOURLY_BUDGET: "guest_pool_hourly_budget",
  DAILY_BUDGET: "daily_budget",
});

/**
 * @param {number} errorCode The MLPA error code of a failed chat request
 * @param {boolean} isGuest Whether the user used Smart Window without an
 *   account when the request failed
 * @returns {?string} The limit from GuestLimits that the chat error tells the
 *   user about, or null if it isn't about a limit on guests
 */
export function guestLimitForChatError(errorCode, isGuest) {
  // Shown to everyone: the rejected guest token has already switched the user
  // to account sign-in by then.
  if (errorCode === MLPAErrors.GUESTS_DISABLED) {
    return GuestLimits.GUESTS_DISABLED;
  }
  if (!isGuest) {
    return null;
  }
  switch (errorCode) {
    case MLPAErrors.DAILY_BUDGET_EXCEEDED:
      return GuestLimits.DAILY_BUDGET;
    case MLPAErrors.GUEST_POOL_BUDGET_EXCEEDED:
      return GuestLimits.GUEST_POOL_HOURLY_BUDGET;
    default:
      return null;
  }
}
