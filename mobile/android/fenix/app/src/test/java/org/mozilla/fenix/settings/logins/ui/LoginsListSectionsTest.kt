/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.settings.logins.ui

import java.time.LocalDate
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Test

class LoginsListSectionsTest {
    private val zone = ZoneOffset.UTC
    private val today = LocalDate.of(2026, 12, 8)

    private fun daysAgo(days: Long): Long = today.minusDays(days).atTime(12, 0).toInstant(zone).toEpochMilli()

    private fun login(
        guid: String,
        url: String = "https://example.com",
        timeLastUsed: Long = 0L,
        timeCreated: Long = 0L,
    ) =
        LoginItem(
            guid = guid,
            url = url,
            username = "",
            password = "",
            timeLastUsed = timeLastUsed,
            timeCreated = timeCreated,
        )

    @Test
    fun `WHEN sorted alphabetically THEN group by the first letter of the site ignoring www`() {
        val items =
            listOf(
                login("0", "https://123.example.com"),
                login("1", "https://amazon.com"),
                login("2", "https://www.apple.com"),
                login("3", "https://bank.com"),
            )

        val sections = items.toSections(LoginsSortOrder.Alphabetical, today, zone)

        assertEquals(
            listOf(
                LoginsListSection(LoginsSectionHeader.Letter("#"), listOf(items[0])),
                LoginsListSection(LoginsSectionHeader.Letter("A"), listOf(items[1], items[2])),
                LoginsListSection(LoginsSectionHeader.Letter("B"), listOf(items[3])),
            ),
            sections,
        )
    }

    @Test
    fun `WHEN sorted by last used THEN group by time period`() {
        val items =
            listOf(
                login("0", timeLastUsed = daysAgo(0)),
                login("1", timeLastUsed = daysAgo(1)),
                login("2", timeLastUsed = daysAgo(3)),
                login("3", timeLastUsed = daysAgo(6)),
                login("4", timeLastUsed = daysAgo(20)),
                login("5", timeLastUsed = daysAgo(45)),
                login("6", timeLastUsed = 0L),
            )

        val sections = items.toSections(LoginsSortOrder.LastUsed, today, zone)

        assertEquals(
            listOf(
                LoginsListSection(LoginsSectionHeader.TimePeriod(LoginsTimePeriod.TODAY), listOf(items[0])),
                LoginsListSection(LoginsSectionHeader.TimePeriod(LoginsTimePeriod.YESTERDAY), listOf(items[1])),
                LoginsListSection(
                    LoginsSectionHeader.TimePeriod(LoginsTimePeriod.LAST_7_DAYS),
                    listOf(items[2], items[3]),
                ),
                LoginsListSection(LoginsSectionHeader.TimePeriod(LoginsTimePeriod.LAST_30_DAYS), listOf(items[4])),
                LoginsListSection(
                    LoginsSectionHeader.TimePeriod(LoginsTimePeriod.OLDER),
                    listOf(items[5], items[6]),
                ),
            ),
            sections,
        )
    }

    @Test
    fun `WHEN sorted by recently added THEN group by the creation date`() {
        val items =
            listOf(
                login("0", timeCreated = daysAgo(0), timeLastUsed = daysAgo(45)),
                login("1", timeCreated = daysAgo(45), timeLastUsed = daysAgo(0)),
            )

        val sections = items.toSections(LoginsSortOrder.RecentlyAdded, today, zone)

        assertEquals(
            listOf(
                LoginsListSection(LoginsSectionHeader.TimePeriod(LoginsTimePeriod.TODAY), listOf(items[0])),
                LoginsListSection(LoginsSectionHeader.TimePeriod(LoginsTimePeriod.OLDER), listOf(items[1])),
            ),
            sections,
        )
    }

    @Test
    fun `WHEN sorted by most used THEN return a single section without a header`() {
        val items = listOf(login("0"), login("1"))

        val sections = items.toSections(LoginsSortOrder.MostUsed, today, zone)

        assertEquals(listOf(LoginsListSection(header = null, items = items)), sections)
    }
}
