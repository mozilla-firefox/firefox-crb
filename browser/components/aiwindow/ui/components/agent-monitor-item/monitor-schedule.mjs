/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Locale-aware helpers for the monitor card's schedule fields and check
 * history. Everything follows the default locale and time zone, and is
 * rebuilt when either changes so a switch of the app language or the system
 * time zone is picked up on the next render.
 */

// Indexed by the weekday values used by the scheduler (0 = Sunday)
const WEEKDAYS = [
  { value: 0, ftlId: "ai-tasks-alert-weekday-sunday" },
  { value: 1, ftlId: "ai-tasks-alert-weekday-monday" },
  { value: 2, ftlId: "ai-tasks-alert-weekday-tuesday" },
  { value: 3, ftlId: "ai-tasks-alert-weekday-wednesday" },
  { value: 4, ftlId: "ai-tasks-alert-weekday-thursday" },
  { value: 5, ftlId: "ai-tasks-alert-weekday-friday" },
  { value: 6, ftlId: "ai-tasks-alert-weekday-saturday" },
];

const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;

// The time picker offers a check time every half hour, from midnight on
const TIME_OPTION_STEP_MINUTES = 30;
const TIME_OPTION_COUNT = MINUTES_PER_DAY / TIME_OPTION_STEP_MINUTES;

let cache = null;

/**
 * @returns {{
 *   timeOptions: Array<{value: string, label: string}>,
 *   weekdays: Array<{value: number, ftlId: string}>,
 *   checkedAtFormat: Intl.DateTimeFormat,
 * }} The formats for the current default locale and time zone
 */
function getLocaleFormats() {
  const { locale, timeZone } = new Intl.DateTimeFormat().resolvedOptions();
  if (cache?.locale === locale && cache.timeZone === timeZone) {
    return cache;
  }

  const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
  const timeOptions = Array.from({ length: TIME_OPTION_COUNT }, (_, slot) => {
    const minutesSinceMidnight = slot * TIME_OPTION_STEP_MINUTES;
    const hour = Math.floor(minutesSinceMidnight / MINUTES_PER_HOUR);
    const minute = minutesSinceMidnight % MINUTES_PER_HOUR;
    const timeDate = new Date();
    timeDate.setHours(hour, minute, 0, 0);
    return {
      value: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
      label: timeFormat.format(timeDate),
    };
  });

  // Intl numbers the days 1 = Monday to 7 = Sunday, where WEEKDAYS has Sunday
  // at 0.
  const firstDay = new Intl.Locale(locale).getWeekInfo?.().firstDay ?? 7;
  const start = firstDay === 7 ? 0 : firstDay;
  const weekdays = [...WEEKDAYS.slice(start), ...WEEKDAYS.slice(0, start)];

  cache = {
    locale,
    timeZone,
    timeOptions,
    weekdays,
    checkedAtFormat: new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }),
  };
  return cache;
}

/**
 * @returns {Array<{value: string, label: string}>} The check times offered by
 *   the create card in 30-minute increments, valued "HH:MM" and labelled in
 *   the locale's time format
 */
export function getTimeOptions() {
  return getLocaleFormats().timeOptions;
}

/**
 * @returns {Array<{value: number, ftlId: string}>} The weekdays starting on
 *   the locale's first day of the week, valued 0 = Sunday
 */
export function getWeekdaysInLocaleOrder() {
  return getLocaleFormats().weekdays;
}

/**
 * @param {Date} date - When a check ran
 * @returns {string} The date and time in the locale's format
 */
export function formatCheckedAt(date) {
  return getLocaleFormats().checkedAtFormat.format(date);
}

/**
 * Rounds the user's local time up to the nearest time option slot, giving the
 * time input a more useful default than always starting at 9:00. Seconds are
 * ignored, so 2:00:10 PM still yields 2:00 PM while 2:01 PM yields 2:30 PM.
 *
 * @param {Date} [now] - The time to round up from
 * @returns {string} An "HH:MM" value matching one of the time options
 */
export function nextTimeOption(now = new Date()) {
  const timeOptions = getTimeOptions();
  const minutesSinceMidnight =
    now.getHours() * MINUTES_PER_HOUR + now.getMinutes();
  const slot = Math.ceil(minutesSinceMidnight / TIME_OPTION_STEP_MINUTES);

  // Wrap past the final 11:30 PM option back to midnight.
  if (slot >= timeOptions.length) {
    return timeOptions[0].value;
  }

  return timeOptions[slot].value;
}
