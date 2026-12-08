/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.settings.logins.ui

import androidx.annotation.StringRes
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import mozilla.components.support.ktx.kotlin.tryGetHostFromUrl
import org.mozilla.fenix.R

private const val DAYS_IN_LAST_7_DAYS_PERIOD = 7L
private const val DAYS_IN_LAST_30_DAYS_PERIOD = 30L
private const val NON_LETTER_SECTION = "#"

/** A header for a group of logins in the logins list. */
internal sealed interface LoginsSectionHeader {
    /** A header for logins whose site starts with [letter]. */
    data class Letter(val letter: String) : LoginsSectionHeader

    /** A header for logins that fall into the time [period]. */
    data class TimePeriod(val period: LoginsTimePeriod) : LoginsSectionHeader
}

/** Time periods used to group logins sorted by a date. */
internal enum class LoginsTimePeriod(@param:StringRes val stringRes: Int) {
    TODAY(R.string.saved_logins_section_today),
    YESTERDAY(R.string.saved_logins_section_yesterday),
    LAST_7_DAYS(R.string.saved_logins_section_last_7_days),
    LAST_30_DAYS(R.string.saved_logins_section_last_30_days),
    OLDER(R.string.saved_logins_section_older),
}

/**
 * A group of logins displayed together in the logins list.
 *
 * @property header The header shown above the group, or null if the group has no header.
 * @property items The logins in the group.
 */
internal data class LoginsListSection(
    val header: LoginsSectionHeader?,
    val items: List<LoginItem>,
)

/** The site of the login without the scheme and "www." prefix, used to sort and group alphabetically. */
internal val LoginItem.displayHost: String
    get() = url.tryGetHostFromUrl().removePrefix("www.")

internal val loginsByDisplayHostComparator: Comparator<LoginItem> =
    compareBy<LoginItem, String>(String.CASE_INSENSITIVE_ORDER) { it.displayHost }.thenBy { it.username }

/**
 * Splits an already sorted list of logins into sections matching [sortOrder].
 *
 * @param sortOrder The order the list is sorted in, which determines how it is sectioned.
 * @param today The current date, used to compute the time periods.
 * @param zoneId The time zone used to convert timestamps to dates.
 */
internal fun List<LoginItem>.toSections(
    sortOrder: LoginsSortOrder,
    today: LocalDate = LocalDate.now(),
    zoneId: ZoneId = ZoneId.systemDefault(),
): List<LoginsListSection> {
    val headerOf: (LoginItem) -> LoginsSectionHeader? =
        when (sortOrder) {
            LoginsSortOrder.Alphabetical -> { item ->
                LoginsSectionHeader.Letter(item.sectionLetter())
            }
            LoginsSortOrder.LastUsed -> { item ->
                LoginsSectionHeader.TimePeriod(timePeriodOf(item.timeLastUsed, today, zoneId))
            }
            LoginsSortOrder.RecentlyAdded -> { item ->
                LoginsSectionHeader.TimePeriod(timePeriodOf(item.timeCreated, today, zoneId))
            }
            LoginsSortOrder.MostUsed -> { _ ->
                null
            }
        }

    return groupBy(headerOf).map { (header, items) -> LoginsListSection(header, items) }
}

private fun LoginItem.sectionLetter(): String {
    val first = displayHost.firstOrNull() ?: return NON_LETTER_SECTION
    return if (first.isLetter()) first.uppercaseChar().toString() else NON_LETTER_SECTION
}

private fun timePeriodOf(epochMillis: Long, today: LocalDate, zoneId: ZoneId): LoginsTimePeriod {
    val date = Instant.ofEpochMilli(epochMillis).atZone(zoneId).toLocalDate()
    return when {
        !date.isBefore(today) -> LoginsTimePeriod.TODAY
        date.isEqual(today.minusDays(1)) -> LoginsTimePeriod.YESTERDAY
        date.isAfter(today.minusDays(DAYS_IN_LAST_7_DAYS_PERIOD)) -> LoginsTimePeriod.LAST_7_DAYS
        date.isAfter(today.minusDays(DAYS_IN_LAST_30_DAYS_PERIOD)) -> LoginsTimePeriod.LAST_30_DAYS
        else -> LoginsTimePeriod.OLDER
    }
}
