/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.google.data.import.bookmarks.store

import mozilla.components.lib.state.Middleware
import mozilla.components.lib.state.Reducer
import mozilla.components.lib.state.Store

/** [Store] for bookmark import feature state. */
class BookmarkImportStore(
    initialState: BookmarkImportState = BookmarkImportState(),
    reducer: Reducer<BookmarkImportState, BookmarkImportAction> = ::bookmarkImportReducer,
    middleware: List<Middleware<BookmarkImportState, BookmarkImportAction>> = emptyList(),
) : Store<BookmarkImportState, BookmarkImportAction>(initialState, reducer, middleware)
