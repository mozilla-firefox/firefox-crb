/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The notification history. Only `defineNotificationHistory` is exported: the
 * history itself, its silo and its connections are created through it, so no
 * code outside this module holds a history.
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";
import { recordKey } from "moz-src:///dom/notification/history/NotificationHistoryDB.sys.mjs";
import {
  SORTABLE,
  validateFilter,
} from "moz-src:///dom/notification/history/NotificationHistoryRequest.sys.mjs";
import { NotificationHistoryUndoStack } from "moz-src:///dom/notification/history/NotificationHistoryUndoStack.sys.mjs";

/**
 * @import { NotificationHistoryRecord } from "moz-src:///dom/notification/history/NotificationHistoryDB.sys.mjs"
 * @import { NotificationHistoryFilter, NotificationHistoryRequest } from "moz-src:///dom/notification/history/NotificationHistoryRequest.sys.mjs"
 * @import { NotificationHistoryUndoState } from "moz-src:///dom/notification/history/NotificationHistoryUndoStack.sys.mjs"
 */

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  AsyncShutdown: "resource://gre/modules/AsyncShutdown.sys.mjs",
  JsonNotificationHistoryDB:
    "moz-src:///dom/notification/history/JsonNotificationHistoryDB.sys.mjs",
  MemoryNotificationHistoryDB:
    "moz-src:///dom/notification/history/MemoryNotificationHistoryDB.sys.mjs",
});

const filesInUse = new Set();

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * @typedef {object} NotificationHistoryChange
 * What happened to one record, to the whole history or to what can be undone.
 * A listener that keeps its own copy applies the changes in order.
 * @property {"added"|"read"|"unread"|"removed"|"cleared"|"undo"} reason
 *   - "added": `record` is now in the history; it takes the place of any
 *     record with the same `key`.
 *   - "read": the record is still there and is now read.
 *   - "unread": the record is still there and is now unread.
 *   - "removed": the record is gone.
 *   - "cleared": a bulk change, with no `key`: reload with `list`.
 *   - "undo": what can be undone changed, the records did not. It has no
 *     `key` and is always the only change of its call.
 * @property {Array<{kind: "removed"|"read", keys: string[]}>} [steps] only for
 *   "undo", see NotificationHistoryUndoState.
 * @property {string} [key] the record's `key`, as `list` returns it.
 * @property {NotificationHistoryRecord & {key: string}} [record] only for
 *   "added" and "unread", which a list of unread records may not have: the
 *   record as `list` returns it. Every listener gets the same object, so it
 *   must not be modified.
 */

/**
 * @typedef {object} NotificationHistoryActivation
 * What `activate` did with a click, and the site it belongs to.
 * @property {boolean} dispatched false when no service worker took the click
 *   (the notification is not persistent, or its worker is not active) and
 *   nothing was opened: the caller may focus or open the site. When true the
 *   caller must not open anything: the service worker got the click, or it was
 *   dropped because the record's scope does not belong to its origin.
 * @property {string} origin with its suffix; equals the `origin` of the
 *   content principal of a tab in the same site, container and private
 *   browsing mode.
 * @property {string} originNoSuffix the URL to open.
 * @property {number} userContextId the container to open it in.
 * @property {boolean} isPrivate whether it belongs in a private window.
 */

function added(record) {
  const key = recordKey(record);
  return { reason: "added", key, record: { ...record, key } };
}

function unread(record) {
  return { ...added(record), reason: "unread" };
}

function removed(record) {
  return { reason: "removed", key: recordKey(record) };
}

/** The values of the options a caller leaves out; see the constructor. */
const DEFAULT_OPTIONS = Object.freeze({
  undoMs: 10 * 1000,
  maxDataLength: 4096,
  maxTextLength: Object.freeze({ title: 256, body: 1024, other: 256 }),
  maxUrlLength: 2048,
});

function cut(text, max) {
  if (typeof text != "string" || text.length <= max) {
    return text;
  }
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

function limitLengths(record, { maxTextLength, maxUrlLength }) {
  record.title = cut(record.title, maxTextLength.title);
  record.body = cut(record.body, maxTextLength.body);
  record.tag = cut(record.tag, maxTextLength.other);
  record.lang = cut(record.lang, maxTextLength.other);
  if (record.icon?.length > maxUrlLength) {
    delete record.icon;
  }
  for (const action of record.actions ?? []) {
    action.name = cut(action.name, maxTextLength.other);
    action.title = cut(action.title, maxTextLength.other);
  }
}

/**
 * The notification history: one storage, the rules and the change listeners.
 * It knows nothing about private browsing; NotificationHistorySilo creates
 * one instance per side with `createPublic` or `createPrivate`.
 *
 * Every operation runs in order, one after the other, so a write that arrives
 * while the file is still loading is not lost.
 */
class NotificationHistory {
  #db;
  #options;
  #limits;
  #queue = Promise.resolve();
  #loaded = false;
  #changeListeners = new Map();
  #undo;

  /**
   * @param {string} fileName the file name in the profile directory.
   * @param {object} options see the constructor.
   * @returns {NotificationHistory}
   */
  static createPublic(fileName, options) {
    const history = new NotificationHistory(
      new lazy.JsonNotificationHistoryDB(fileName),
      options
    );
    history.#blockShutdown(`NotificationHistory: ${fileName}`);
    return history;
  }

  /**
   * @param {object} options see the constructor.
   * @returns {NotificationHistory} a history kept in memory only.
   */
  static createPrivate(options) {
    return new NotificationHistory(
      new lazy.MemoryNotificationHistoryDB(),
      options
    );
  }

  /**
   * Use createPublic or createPrivate instead.
   *
   * @param {NotificationHistoryDB} db
   * @param {object} options
   * @param {{persistent: boolean, nonPersistent: boolean}} options.accept
   *   which kinds of notification `add` stores.
   * @param {{maxEntries: number, maxAgeDays: number,
   *   maxEntriesPerOrigin?: number}|null} options.retention
   *   records over these limits are purged at load, on every `add` and on
   *   `prune`, oldest first. `maxEntriesPerOrigin` counts by `origin`, with suffix.
   *   `maxEntries` also caps how many keys a filter can name; with no
   *   retention there is no cap.
   * @param {number} [options.undoMs] how long a `remove` or a
   *   `markRead` can be undone, 10 seconds by default; 0 means there is no
   *   Undo.
   * @param {number} [options.maxDataLength] above this length,
   *   `dataSerialized` is not stored.
   * @param {{title: number, body: number, other: number}}
   *   [options.maxTextLength] `add` cuts the title, the body and the other
   *   texts (tag, lang, action name and title) to these lengths.
   * @param {number} [options.maxUrlLength] above this length, `add` does
   *   not store an icon URL.
   */
  constructor(db, options) {
    this.#db = db;
    this.#options = { ...DEFAULT_OPTIONS, ...options };
    this.#limits = { maxKeys: this.#options.retention?.maxEntries };
    this.#undo = new NotificationHistoryUndoStack({
      undoMs: this.#options.undoMs,
      onChange: state => this.#notify([{ reason: "undo", ...state }]),
    });
  }

  /**
   * @returns {NotificationHistoryUndoState}
   */
  get undoState() {
    return this.#undo.state;
  }

  /**
   * @returns {NotificationHistoryConnection}
   */
  connect() {
    return new NotificationHistoryConnection(this);
  }

  #enqueue(operation) {
    const result = this.#queue.then(async () => {
      if (!this.#loaded) {
        this.#loaded = true;
        // Not notified: no listener has seen these records yet.
        await this.#prune();
      }
      return operation();
    });
    this.#queue = result.catch(() => {});
    return result;
  }

  // Holds profile-change-teardown until the queue is empty, so the records a
  // queued operation writes reach JSONFile before its own blocker saves them at
  // profile-before-change. Data clearing on shutdown runs in
  // profile-change-teardown too (Places' shutdown client), so its purges are
  // waited for as well.
  #blockShutdown(name) {
    const phase = lazy.AsyncShutdown.profileChangeTeardown;
    if (phase.isClosed) {
      return;
    }
    phase.addBlocker(name, async () => {
      let queue;
      while (queue !== this.#queue) {
        queue = this.#queue;
        await queue;
      }
    });
  }

  /**
   * @param {NotificationHistoryRequest} request
   * @returns {Promise<Array<NotificationHistoryRecord & {key: string}>>}
   *   each record with its `recordKey`, the id a UI passes back to name it.
   */
  async list({ filter, sort = { field: "timestamp", dir: "desc" }, limit }) {
    filter = validateFilter(filter, this.#limits);
    if (
      !SORTABLE.includes(sort?.field) ||
      (sort.dir != "asc" && sort.dir != "desc")
    ) {
      throw new TypeError("Bad value for notification history request: sort");
    }
    if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0)) {
      throw new TypeError("Bad value for notification history request: limit");
    }
    sort = structuredClone(sort);
    const records = await this.#enqueue(() =>
      this.#db.query(filter, sort, limit)
    );
    for (const record of records) {
      record.key = recordKey(record);
    }
    return records;
  }

  /**
   * Stores a shown notification. A notification with the same origin and tag
   * replaces the older one.
   *
   * @param {NotificationHistoryRecord} record
   */
  async add(record) {
    if (
      typeof record?.id != "string" ||
      typeof record.origin != "string" ||
      !Number.isFinite(record.timestamp)
    ) {
      throw new TypeError(
        "A notification history record needs id, origin and timestamp"
      );
    }
    const kind = record.serviceWorkerRegistrationScope
      ? "persistent"
      : "nonPersistent";
    if (!this.#options.accept[kind]) {
      return undefined;
    }
    record = structuredClone(record);
    return this.#enqueue(async () => {
      if (record.dataSerialized?.length > this.#options.maxDataLength) {
        delete record.dataSerialized;
      }
      limitLengths(record, this.#options);
      const changes = [];
      if (record.tag) {
        const sameTag = { origin: record.origin, tag: record.tag };
        const replaced = await this.#db.query(sameTag);
        // Even with nothing to replace: an Undo copy may have the same tag.
        await this.#purge(sameTag);
        changes.push(
          ...replaced.filter(old => old.id != record.id).map(removed)
        );
      }
      await this.#db.insert([record]);
      changes.push(added(record));
      changes.push(...(await this.#prune()).map(removed));
      this.#notify(changes);
    });
  }

  /**
   * Marks the records read; `undo` can revert it for `options.undoMs`.
   *
   * @param {NotificationHistoryFilter} filter
   */
  async markRead(filter) {
    filter = validateFilter(filter, this.#limits);
    return this.#enqueue(async () => {
      const records = await this.#markRead(filter);
      await this.#undo.push("read", records);
    });
  }

  /**
   * Marks a clicked record read, with no Undo: the user opened it.
   *
   * @param {string} key the record's `key`, as `list` returned it.
   */
  async markClicked(key) {
    const filter = validateFilter({ keys: [key] }, this.#limits);
    return this.#enqueue(async () => {
      await this.#markRead(filter);
    });
  }

  /**
   * @param {NotificationHistoryFilter} filter
   * @returns {Promise<NotificationHistoryRecord[]>} the records that were
   *   unread, as they were before.
   */
  async #markRead(filter) {
    const unseen = { ...filter, unseen: true };
    const records = await this.#db.query(unseen);
    if (records.length) {
      await this.#db.update(unseen, { read: true });
      this.#notify(records.map(r => ({ reason: "read", key: recordKey(r) })));
    }
    return records;
  }

  /**
   * Responds to a click on a history entry, entirely from this history's own
   * record, never from `NotificationStorage` (which drops its entry as soon
   * as the notification closes, well before our own record does, and never
   * keeps one at all for a non-persistent notification). The record is
   * handed to `nsINotificationHandler.respondOnClickWithEntry`, which
   * dispatches `notificationclick` to the service worker of a persistent
   * notification if it is still registered. It never opens a stored link,
   * nor any window: when nothing was dispatched, the caller decides what to
   * do. The record is marked read whatever the result, same as a native
   * click.
   *
   * @param {string} key the record's `key`, as `list` returned it.
   * @param {string} [action] empty for a body click.
   * @returns {Promise<?NotificationHistoryActivation>} null when the record is
   *   gone.
   */
  async activate(key, action = "") {
    const [record] = await this.#enqueue(() =>
      this.#db.query(validateFilter({ keys: [key] }, this.#limits))
    );
    if (!record) {
      return null;
    }
    this.markClicked(key).catch(console.error);
    const principal =
      Services.scriptSecurityManager.createContentPrincipalFromOrigin(
        record.origin
      );
    const dispatched = Cc["@mozilla.org/notification-handler;1"]
      .getService(Ci.nsINotificationHandler)
      .respondOnClickWithEntry(principal, record, action);
    return {
      dispatched,
      origin: record.origin,
      originNoSuffix: principal.originNoSuffix,
      userContextId: principal.userContextId,
      isPrivate: principal.privateBrowsingId > 0,
    };
  }

  /**
   * Deletes the records; `undo` can put them back for `options.undoMs`.
   *
   * @param {NotificationHistoryFilter} filter
   */
  async remove(filter) {
    filter = validateFilter(filter, this.#limits);
    const isBulk = !Object.keys(filter).length;
    return this.#enqueue(async () => {
      const records = await this.#db.query(filter);
      await this.#db.delete(filter);
      if (!records.length) {
        return;
      }
      this.#notify(isBulk ? [{ reason: "cleared" }] : records.map(removed));
      await this.#undo.push("removed", records);
    });
  }

  /**
   * Puts records back as they were before every `remove` and `markRead` that
   * can still be undone.
   *
   * @param {string[]} [keys] the records of the newest `remove` or `markRead`
   *   if missing.
   * @returns {Promise<boolean>} whether anything was reverted.
   */
  async undo(keys) {
    if (keys !== undefined) {
      ({ keys } = validateFilter({ keys }, this.#limits));
    }
    return this.#enqueue(async () => {
      const records = await this.#undo.take(keys);
      if (!records.length) {
        return false;
      }
      const present = await this.#db.query({ keys: records.map(recordKey) });
      const presentKeys = new Set(present.map(recordKey));
      await this.#db.insert(records);
      this.#notify(
        records.map(r => (presentKeys.has(recordKey(r)) ? unread(r) : added(r)))
      );
      return true;
    });
  }

  /**
   * Deletes with no Undo copy, and drops matching Undo copies too. Used for
   * data clearing and the end of a private session.
   *
   * @param {NotificationHistoryFilter} filter
   */
  async purge(filter) {
    filter = validateFilter(filter, this.#limits);
    if (!Object.keys(filter).length && !this.#loaded) {
      // Nothing is left to prune: do not load the storage just to purge it.
      this.#loaded = true;
    }
    return this.#enqueue(async () => {
      if (await this.#purge(filter)) {
        this.#notify([{ reason: "cleared" }]);
      }
    });
  }

  async #purge(filter) {
    await this.#undo.purge(filter);
    return this.#db.delete(filter);
  }

  /**
   * Deletes the records over `options.retention`, with no Undo copy.
   */
  async prune() {
    return this.#enqueue(async () => {
      const deleted = await this.#prune();
      if (deleted.length) {
        this.#notify(deleted.map(removed));
      }
    });
  }

  /**
   * @returns {Promise<NotificationHistoryRecord[]>} the records it deleted.
   */
  async #prune() {
    const retention = this.#options.retention;
    if (!retention) {
      return [];
    }
    const receivedBefore = Date.now() - retention.maxAgeDays * DAY_MS;
    const expired = await this.#db.query({ receivedBefore });
    await this.#purge({ receivedBefore });
    const records = await this.#db.query(
      {},
      { field: "timestamp", dir: "desc" }
    );
    const perOrigin = new Map();
    const excess = [];
    let kept = 0;
    for (const record of records) {
      const inOrigin = (perOrigin.get(record.origin) ?? 0) + 1;
      perOrigin.set(record.origin, inOrigin);
      if (
        kept >= retention.maxEntries ||
        inOrigin > (retention.maxEntriesPerOrigin ?? Infinity)
      ) {
        excess.push(record);
      } else {
        kept++;
      }
    }
    if (excess.length) {
      await this.#purge({ keys: excess.map(recordKey) });
    }
    return [...expired, ...excess];
  }

  /**
   * @param {(changes: NotificationHistoryChange[]) => void} fn called once
   *   after each operation that changed records, and once each time what can
   *   be undone changes.
   * @param {NotificationHistoryConnection} owner the connection that added it.
   */
  addChangeListener(fn, owner) {
    this.#changeListeners.set(fn, owner);
  }

  removeChangeListener(fn) {
    this.#changeListeners.delete(fn);
  }

  removeChangeListenersFor(owner) {
    for (const [fn, o] of this.#changeListeners) {
      if (o === owner) {
        this.#changeListeners.delete(fn);
      }
    }
  }

  /**
   * @param {NotificationHistoryChange[]} changes
   */
  #notify(changes) {
    for (const fn of this.#changeListeners.keys()) {
      try {
        fn(changes);
      } catch (e) {
        console.error(e);
      }
    }
  }
}

/**
 * What consumers hold: a narrow API on one shared history. It keeps no state
 * besides that history.
 */
class NotificationHistoryConnection {
  #history;

  constructor(history) {
    this.#history = history;
  }

  /**
   * @param {NotificationHistoryRequest} request
   * @returns {Promise<NotificationHistoryRecord[]>}
   */
  list({ filter, sort, limit }) {
    return this.#history.list({ filter, sort, limit });
  }

  /**
   * @param {string[]} keys the records' `key`, as `list` returned them.
   */
  markRead(keys) {
    return this.#history.markRead({ keys });
  }

  markAllRead() {
    return this.#history.markRead({ unseen: true });
  }

  /**
   * Responds to a click on a record, and marks it read.
   *
   * @param {string} key the record's `key`, as `list` returned it.
   * @param {string} [action]
   * @returns {Promise<?NotificationHistoryActivation>} see
   *   `NotificationHistory.activate`.
   */
  activate(key, action) {
    return this.#history.activate(key, action);
  }

  /**
   * @param {string[]} keys the records' `key`, as `list` returned them.
   */
  remove(keys) {
    return this.#history.remove({ keys });
  }

  removeAll() {
    return this.#history.remove({});
  }

  /**
   * Puts records back as they were before every removal and read mark that can
   * still be undone, whichever connection to this history made them.
   *
   * @param {string[]} [keys] the records' `key`. If missing, every record of
   *   the newest `remove`, `removeAll`, `markRead` or `markAllRead`.
   * @returns {Promise<boolean>} whether anything was reverted.
   */
  undo(keys) {
    return this.#history.undo(keys);
  }

  /**
   * What can be undone now, for a UI that opens late; later states come as
   * "undo" changes. Add the listener first, so none is missed.
   *
   * @returns {NotificationHistoryUndoState}
   */
  getUndoState() {
    return this.#history.undoState;
  }

  /**
   * @param {(changes: NotificationHistoryChange[]) => void} fn called once
   *   after each operation that changed records, and once each time what can
   *   be undone changes.
   */
  addListener(fn) {
    this.#history.addChangeListener(fn, this);
  }

  removeListener(fn) {
    this.#history.removeChangeListener(fn);
  }

  disconnect() {
    this.#history.removeChangeListenersFor(this);
  }
}

/**
 * @param {nsINotificationStorageEntry} entry
 * @param {string} scope empty for a non-persistent notification.
 * @param {nsIPrincipal} principal the principal the parent validated; the
 *   origin fields never come from the entry.
 * @returns {NotificationHistoryRecord}
 */
function toRecord(entry, scope, principal) {
  let baseDomain = "";
  try {
    baseDomain = principal.baseDomain;
  } catch (e) {}
  const record = {
    id: entry.id,
    title: entry.title,
    dir: entry.dir,
    lang: entry.lang,
    body: entry.body,
    tag: entry.tag,
    icon: entry.icon,
    requireInteraction: entry.requireInteraction,
    silent: entry.silent,
    dataSerialized: entry.dataSerialized,
    actions: entry.actions.map(({ name, title }) => ({ name, title })),
    timestamp: Date.now(),
    origin: principal.origin,
    originNoSuffix: principal.originNoSuffix,
    baseDomain,
    userContextId: principal.userContextId,
    read: false,
  };
  if (scope) {
    record.serviceWorkerRegistrationScope = scope;
  }
  return record;
}

/**
 * A public history on one file and a private one in memory, created lazily.
 * The private one is emptied when the last private window closes. Only
 * `defineNotificationHistory` creates one.
 */
class NotificationHistorySilo {
  #fileName;
  #options;
  #publicHistory = null;
  #privateHistory = null;

  /**
   * @param {string} fileName the file name in the profile directory.
   * @param {object} options passed to both histories, see NotificationHistory.
   */
  constructor(fileName, options) {
    this.#fileName = fileName;
    this.#options = options;
  }

  get #public() {
    return (this.#publicHistory ??= NotificationHistory.createPublic(
      this.#fileName,
      this.#options
    ));
  }

  get #private() {
    if (!this.#privateHistory) {
      this.#privateHistory = NotificationHistory.createPrivate(this.#options);
      Services.obs.addObserver(
        () => this.#privateHistory.purge({}),
        "last-pb-context-exited"
      );
    }
    return this.#privateHistory;
  }

  /**
   * @param {{isPrivate: boolean}} options which history to connect to.
   * @returns {NotificationHistoryConnection} a new connection; call
   *   `disconnect()` on it when done.
   */
  connect({ isPrivate }) {
    return (isPrivate ? this.#private : this.#public).connect();
  }

  /**
   * Purges both histories. The public one is reached even if it was not used
   * yet, so data clearing also clears the file.
   *
   * @param {NotificationHistoryFilter} filter
   */
  async purge(filter) {
    await Promise.all([
      this.#public.purge(filter),
      this.#privateHistory?.purge(filter),
    ]);
  }

  /**
   * Prunes both histories. The public one is reached even if it was not used
   * yet, so records also expire in a session that never uses the history.
   */
  async prune() {
    await Promise.all([this.#public.prune(), this.#privateHistory?.prune()]);
  }

  /**
   * Each of these goes to the history of `principal`: the private one for a
   * private browsing principal.
   *
   * @param {nsIPrincipal} principal
   * @param {NotificationHistoryRecord} record
   */
  add(principal, record) {
    return this.#historyFor(principal).add(record);
  }

  /**
   * @param {nsIPrincipal} principal
   * @param {string} key
   */
  markClicked(principal, key) {
    return this.#historyFor(principal).markClicked(key);
  }

  #historyFor(principal) {
    return principal.privateBrowsingId > 0 ? this.#private : this.#public;
  }
}

/**
 * Passes what XPCOM reports about web notifications, data clearing and the
 * daily idle to a silo. XPCOM builds it without arguments, so
 * `defineNotificationHistory` subclasses it to supply `state`.
 */
class NotificationHistoryRecorder {
  QueryInterface = ChromeUtils.generateQI(["nsIObserver"]);
  #state;

  /**
   * @param {{enabled: boolean, silo: NotificationHistorySilo}} state both are
   *   lazy getters, so read them only when needed.
   */
  constructor(state) {
    this.#state = state;
  }

  /**
   * Called by C++ through the "web-notification-listeners" category when
   * a notification is shown or clicked, by ClearDataService with
   * "notification-history-purge", and by the idle service through the
   * "idle-daily" category, about once a day.
   *
   * @param {nsIPropertyBag2|null} subject
   * @param {string} topic
   * @param {string} data the NotificationHistoryFilter to purge, as JSON.
   */
  observe(subject, topic, data) {
    if (topic == "notification-history-purge") {
      this.#state.silo.purge(JSON.parse(data)).catch(console.error);
      return;
    }
    if (topic == "idle-daily") {
      this.#state.silo.prune().catch(console.error);
      return;
    }
    if (!this.#state.enabled) {
      return;
    }
    const bag = subject.QueryInterface(Ci.nsIPropertyBag2);
    const principal = bag.getPropertyAsInterface("principal", Ci.nsIPrincipal);
    if (!principal.isContentPrincipal) {
      return;
    }
    switch (topic) {
      case "web-notification-api-shown": {
        const entry = bag.getPropertyAsInterface(
          "notification",
          Ci.nsINotificationStorageEntry
        );
        const scope = bag.getPropertyAsAString("scope");
        this.#state.silo
          .add(principal, toRecord(entry, scope, principal))
          .catch(console.error);
        break;
      }
      case "web-notification-api-clicked": {
        const key = recordKey({
          origin: principal.origin,
          id: bag.getPropertyAsAString("id"),
        });
        this.#state.silo.markClicked(principal, key).catch(console.error);
        break;
      }
    }
  }
}

/**
 * Defines a notification history for the caller's module: a silo on
 * `fileName`, created on the first connection or notification. Only one
 * caller may use a given file.
 *
 * @param {string} fileName the file name in the profile directory.
 * @param {object} options passed to both histories, see NotificationHistory,
 *   plus:
 * @param {string} options.enabledPref the boolean pref that says whether the
 *   history can be connected to and whether shown and clicked notifications
 *   are recorded; data clearing and the daily prune run regardless.
 * @returns {{connect: (options: {isPrivate: boolean}) =>
 *   ?NotificationHistoryConnection, Recorder: Function}} `connect` returns a
 *   new connection on the private or the public history, or null when the pref
 *   is false; call `disconnect()` on it when done. A module that serves UIs
 *   exports a function that takes their window instead, so they never choose.
 *   `Recorder` is the class for the caller's components.conf entry in the
 *   "web-notification-listeners" category and, only if `options.retention` is
 *   set, the "idle-daily" one.
 */
export function defineNotificationHistory(
  fileName,
  { enabledPref, ...options }
) {
  if (filesInUse.has(fileName)) {
    throw new Error(`${fileName} already has a notification history`);
  }
  filesInUse.add(fileName);

  const state = {};
  XPCOMUtils.defineLazyPreferenceGetter(state, "enabled", enabledPref, false);
  ChromeUtils.defineLazyGetter(
    state,
    "silo",
    () => new NotificationHistorySilo(fileName, options)
  );

  return Object.freeze({
    connect: ({ isPrivate }) =>
      state.enabled ? state.silo.connect({ isPrivate }) : null,
    Recorder: class extends NotificationHistoryRecorder {
      constructor() {
        super(state);
      }
    },
  });
}
