/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";
import {
  HistoryContainerBase,
  HistoryContainerRegistry,
} from "moz-src:///browser/components/places/history/HistoryContainerBase.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  PlacesUtils: "resource://gre/modules/PlacesUtils.sys.mjs",
});

/**
 * @typedef {object} DatePeriod
 *   A defined period of time.
 * @property {Date} startDate
 *   The beginning of this period, inclusive.
 * @property {Date} endDate
 *   The end of this period, exclusive.
 */

/**
 * A history container for a fixed date period.
 */
export class HistoryDateContainer extends HistoryContainerBase {
  /** @type {number} */
  #startDateTimestamp;
  /** @type {number} */
  #endDateTimestamp;
  /** @type {string} */
  relativePeriod;

  static RELATIVE_PERIOD = Object.freeze({
    TODAY: "today",
    YESTERDAY: "yesterday",
    THIS_MONTH: "this-month",
    PREV_MONTH: "previous-month",
  });

  /**
   * Construct a new date container.
   *
   * The container's date period is copied from the one given here, and should
   * be considered immutable. Calling `setDate()` on start or end date after
   * construction has no effect.
   *
   * @param {DatePeriod} datePeriod
   * @param {string} relativePeriod
   */
  constructor(datePeriod, relativePeriod) {
    super();
    this.#startDateTimestamp = datePeriod.startDate.getTime();
    this.#endDateTimestamp = datePeriod.endDate.getTime();
    this.relativePeriod = relativePeriod;
  }

  get datePeriod() {
    return {
      startDate: new Date(this.#startDateTimestamp),
      endDate: new Date(this.#endDateTimestamp),
    };
  }

  get startDate() {
    return new Date(this.#startDateTimestamp);
  }

  key() {
    return `${this.#startDateTimestamp}:${this.#endDateTimestamp}`;
  }

  /**
   * Ensure we're using the updated relative period, as the previous discovery
   * may have taken place on a different day.
   *
   * @param {HistoryDateContainer} newContainer
   */
  adoptContainer(newContainer) {
    this.relativePeriod = newContainer.relativePeriod;
  }

  async fetchHistory() {
    const { startDate, endDate } = this.datePeriod;
    const db = await lazy.PlacesUtils.promiseDBConnection();
    const visits = [];
    await db.executeCached(
      `SELECT MAX(v.visit_date) AS visit_date, h.title, h.url, h.guid,
              v.userContextId
       FROM moz_historyvisits v
       JOIN moz_places h ON h.id = v.place_id
       WHERE v.visit_date >= :startDate AND v.visit_date < :endDate
         AND h.hidden = 0
       GROUP BY v.place_id, v.userContextId
       ORDER BY visit_date DESC, h.id DESC, v.userContextId`,
      {
        startDate: lazy.PlacesUtils.toPRTime(startDate),
        endDate: lazy.PlacesUtils.toPRTime(endDate),
      },
      row => {
        visits.push({
          date: lazy.PlacesUtils.toDate(row.getResultByName("visit_date")),
          title: row.getResultByName("title"),
          url: row.getResultByName("url"),
          guid: row.getResultByName("guid"),
          userContextId: row.getResultByName("userContextId"),
        });
      }
    );
    return visits;
  }

  /**
   * Remove every visit in this period from history, whether or not the
   * container is loaded.
   *
   * @returns {Promise<boolean>}
   *   `true` if at least one visit was removed, `false` otherwise.
   */
  removeFromHistory() {
    const { startDate, endDate } = this.datePeriod;
    return lazy.PlacesUtils.history.removeVisitsByFilter({
      beginDate: startDate,
      exclusiveEndDate: endDate,
    });
  }
}

/**
 * A registry of date containers in history.
 *
 * Upon creation, it populates itself with a list of periods that we expect
 * to show in the UI:
 *
 * - Today
 * - Yesterday
 * - (One day for each of the previous days this month)
 * - (One month for each of the previous months)
 *
 * The containers are initially unloaded. We wait for a container to load before
 * fetching any lists of visits.
 *
 * @augments {HistoryContainerRegistry<HistoryDateContainer>}
 */
export class HistoryDateRegistry extends HistoryContainerRegistry {
  static get now() {
    return new Date();
  }

  /**
   * Create the date groups we expect to show in the UI. Filter groups based on
   * whether they currently have any history visits.
   *
   * @returns {Promise<HistoryDateContainer[]>}
   */
  async discover() {
    const now = HistoryDateRegistry.now;
    const oldestDate = await HistoryDateRegistry.#getOldestDateInHistory();
    if (oldestDate === null) {
      return [];
    }

    const today = HistoryDateRegistry.#getDayPeriod(now);
    const yesterday = HistoryDateRegistry.#getDayPeriod(now, -1);
    const candidatePeriods = [
      {
        period: today,
        relative: HistoryDateContainer.RELATIVE_PERIOD.TODAY,
      },
      {
        period: yesterday,
        relative: HistoryDateContainer.RELATIVE_PERIOD.YESTERDAY,
      },
      ...HistoryDateRegistry.#getDaysThisMonth(today.startDate, oldestDate),
      ...HistoryDateRegistry.#getPreviousMonths(today.startDate, oldestDate),
    ];
    const datePeriods =
      await HistoryDateRegistry.#getDatePeriodsWithVisits(candidatePeriods);
    return datePeriods.map(
      ({ period, relative }) => new HistoryDateContainer(period, relative)
    );
  }

  /**
   * Find the date of the oldest visit in history.
   *
   * If there is no history, returns `null`.
   *
   * @returns {Promise<Date | null>}
   */
  static async #getOldestDateInHistory() {
    const db = await lazy.PlacesUtils.promiseDBConnection();
    const [row] = await db.executeCached(
      `SELECT v.visit_date
       FROM moz_historyvisits v JOIN moz_places h ON h.id = v.place_id
       WHERE h.hidden = 0
       ORDER BY v.visit_date ASC
       LIMIT 1`
    );
    if (!row) {
      return null;
    }
    return lazy.PlacesUtils.toDate(row.getResultByName("visit_date"));
  }

  /**
   * Filter through the given list of date periods, keeping those with at least
   * one visit in history.
   *
   * @param {{ period: DatePeriod; relative: string; }[]} datePeriods
   * @returns {Promise<{ period: DatePeriod; relative: string; }[]>}
   */
  static async #getDatePeriodsWithVisits(datePeriods) {
    // Construct a list of params to bind to the SQL query, i.e. a list of:
    // { startDate: Date; endDate: Date; index: number; }
    const paramsList = datePeriods.map(
      ({ period: { startDate, endDate } }, index) => ({
        startDate: lazy.PlacesUtils.toPRTime(startDate),
        endDate: lazy.PlacesUtils.toPRTime(endDate),
        index,
      })
    );
    if (!paramsList.length) {
      return datePeriods;
    }

    // Determine the periods to keep (by index).
    const validIndices = new Set();
    const db = await lazy.PlacesUtils.promiseDBConnection();
    await db.executeCached(
      `SELECT :index AS period_index
       WHERE EXISTS (
         SELECT 1 FROM moz_historyvisits v
         JOIN moz_places h ON h.id = v.place_id
         WHERE v.visit_date >= :startDate AND v.visit_date < :endDate
           AND h.hidden = 0
       )`,
      paramsList,
      row => validIndices.add(row.getResultByName("period_index"))
    );

    return datePeriods.filter((_, index) => validIndices.has(index));
  }

  /**
   * Get the period which spans the length of the given day.
   *
   * e.g. If given `date` is the current day, then we return a `DatePeriod`
   * where `startDate` is the exact start of today (0:00:00), and `endDate` is
   * the exact start of tomorrow.
   *
   * @param {Date} date
   * @param {number} [offset] Calendar days relative to the given date.
   * @returns {DatePeriod}
   */
  static #getDayPeriod(date, offset = 0) {
    const year = date.getFullYear();
    const month = date.getMonth();
    const day = date.getDate() + offset;
    return {
      startDate: new Date(year, month, day),
      endDate: new Date(year, month, day + 1),
    };
  }

  /**
   * Construct a `DatePeriod` for each of the earlier days in this month,
   * excluding today and yesterday, until `oldestDate` is reached.
   *
   * @param {Date} today
   * @param {Date} oldestDate
   * @returns {{ period: DatePeriod; relative: string; }[]}
   */
  static #getDaysThisMonth(today, oldestDate) {
    const startOfCurrentMonth = new Date(
      today.getFullYear(),
      today.getMonth(),
      1
    );
    const datePeriods = [];
    let endDate = HistoryDateRegistry.#getDayPeriod(today, -1).startDate;
    while (endDate > startOfCurrentMonth && endDate > oldestDate) {
      const period = HistoryDateRegistry.#getDayPeriod(endDate, -1);
      datePeriods.push({
        period,
        relative: HistoryDateContainer.RELATIVE_PERIOD.THIS_MONTH,
      });
      endDate = period.startDate;
    }
    return datePeriods;
  }

  /**
   * Construct a `DatePeriod` for each of the previous months, until
   * `oldestDate` is reached.
   *
   * If yesterday falls on the previous month, it will *not* be included in its
   * respective `DatePeriod`.
   *
   * @param {Date} today
   * @param {Date} oldestDate
   * @returns {{ period: DatePeriod; relative: string; }[]}
   */
  static #getPreviousMonths(today, oldestDate) {
    const startOfCurrentMonth = new Date(
      today.getFullYear(),
      today.getMonth(),
      1
    );
    const yesterday = HistoryDateRegistry.#getDayPeriod(today, -1).startDate;
    const datePeriods = [];
    let endDate =
      yesterday < startOfCurrentMonth ? yesterday : startOfCurrentMonth;
    while (endDate > oldestDate) {
      const previousDay = HistoryDateRegistry.#getDayPeriod(
        endDate,
        -1
      ).startDate;
      const startDate = new Date(
        previousDay.getFullYear(),
        previousDay.getMonth(),
        1
      );
      datePeriods.push({
        period: { startDate, endDate },
        relative: HistoryDateContainer.RELATIVE_PERIOD.PREV_MONTH,
      });
      endDate = startDate;
    }
    return datePeriods;
  }
}
