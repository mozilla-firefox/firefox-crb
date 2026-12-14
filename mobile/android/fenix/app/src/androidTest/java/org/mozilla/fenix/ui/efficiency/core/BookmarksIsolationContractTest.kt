/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.ui.efficiency.core

import kotlinx.coroutines.runBlocking
import mozilla.appservices.places.BookmarkRoot
import mozilla.components.concept.storage.BookmarkNode
import mozilla.components.concept.storage.BookmarksStorage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test
import org.mozilla.fenix.ext.components
import org.mozilla.fenix.helpers.TestHelper.appContext
import org.mozilla.fenix.ui.efficiency.helpers.AppDataCleaner
import org.mozilla.fenix.ui.efficiency.helpers.BaseTest
import org.mozilla.fenix.ui.efficiency.helpers.StateProbe

class BookmarksIsolationContractTest : BaseTest() {
    private val bookmarksStorage
        get() = appContext.components.core.bookmarksStorage

    @Test
    fun cleanupRemovesTheBookmarkSearchNavigationFixture() {
        on.bookmarkSearch.navigateToPage()
        val bookmarks = runBlocking { bookmarksStorage.getTree(BookmarkRoot.Mobile.id).getOrThrow()?.children }
        assertEquals("Mozilla", bookmarks?.single()?.title)

        runBlocking { AppDataCleaner.clearBookmarks(bookmarksStorage) }

        assertEquals(0, StateProbe.sample()["bookmarks"])
    }

    @Test
    fun cleanupSurfacesBookmarkReadFailure() {
        val failure = IllegalStateException("Bookmark storage read failed")
        val storage =
            object : BookmarksStorage by bookmarksStorage {
                override suspend fun getTree(guid: String, recursive: Boolean): Result<BookmarkNode?> =
                    Result.failure(failure)
            }

        val result = runCatching { runBlocking { AppDataCleaner.clearBookmarks(storage) } }

        assertSame(failure, result.exceptionOrNull())
    }

    @Test
    fun cleanupSurfacesBookmarkDeleteFailureAndStillRemovesOtherBookmarks() {
        val blockedGuid = addBookmark("Blocked", position = 0u)
        addBookmark("Removable", position = 1u)
        val failure = IllegalStateException("Bookmark storage delete failed")
        val storage =
            object : BookmarksStorage by bookmarksStorage {
                override suspend fun deleteNode(guid: String): Result<Boolean> =
                    if (guid == blockedGuid) Result.failure(failure) else bookmarksStorage.deleteNode(guid)
            }

        val result = runCatching { runBlocking { AppDataCleaner.clearBookmarks(storage) } }

        assertSame(failure, result.exceptionOrNull())
        assertEquals(
            listOf(blockedGuid),
            runBlocking {
                bookmarksStorage.getTree(BookmarkRoot.Mobile.id).getOrThrow()?.children?.map { it.guid }
            },
        )
    }

    @Test
    fun cleanupReportsTwoFailedDeletionsAndStillRemovesTheNextBookmark() {
        val firstGuid = addBookmark("First blocked bookmark", position = 0u)
        val secondGuid = addBookmark("Second blocked bookmark", position = 1u)
        val removableGuid = addBookmark("Removable bookmark", position = 2u)
        val firstFailure = IllegalStateException("First deletion failed")
        val secondFailure = IllegalStateException("Second deletion failed")
        val attempted = mutableListOf<String>()
        val storage =
            object : BookmarksStorage by bookmarksStorage {
                override suspend fun deleteNode(guid: String): Result<Boolean> {
                    attempted += guid
                    return when (guid) {
                        firstGuid -> Result.failure(firstFailure)
                        secondGuid -> Result.failure(secondFailure)
                        else -> bookmarksStorage.deleteNode(guid)
                    }
                }
            }

        val result = runCatching { runBlocking { AppDataCleaner.clearBookmarks(storage) } }
        val failure = checkNotNull(result.exceptionOrNull())

        assertEquals(
            "Failed to delete 2 bookmarks. First error was IllegalStateException: First deletion failed",
            failure.message,
        )
        assertSame(firstFailure, failure.cause)
        assertEquals(listOf(secondFailure), failure.suppressed.toList())
        assertEquals(listOf(firstGuid, secondGuid, removableGuid), attempted)
        assertEquals(
            listOf(firstGuid, secondGuid),
            runBlocking {
                bookmarksStorage.getTree(BookmarkRoot.Mobile.id).getOrThrow()?.children?.map { it.guid }
            },
        )
    }

    private fun addBookmark(title: String, position: UInt): String = runBlocking {
        bookmarksStorage.addItem(BookmarkRoot.Mobile.id, "https://example.com/$position", title, position).getOrThrow()
    }
}
