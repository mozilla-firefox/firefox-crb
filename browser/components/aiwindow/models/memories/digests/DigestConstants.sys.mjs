/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { SCHEDULE_TYPES } from "moz-src:///browser/components/aiwindow/models/agents/Schedule.sys.mjs";
import {
  SEARCH_ENGINE_DOMAINS,
  SKIP_ONLY_DOMAINS,
} from "moz-src:///browser/components/aiwindow/models/memories/MemoriesConstants.sys.mjs";

/**
 * Digest statuses
 */
export const DIGEST_STATUS = Object.freeze({
  ENABLED: "enabled",
  DISABLED: "disabled",
  SUGGESTED: "suggested",
});

/**
 * Digest schedule types
 */
export const DIGEST_SCHEDULE_TYPE = Object.freeze({
  DAILY: SCHEDULE_TYPES.DAILY,
  WEEKLY: SCHEDULE_TYPES.WEEKLY,
  ON_DEMAND: "on-demand",
});

/**
 * Digest lengths. Not stored yet: DigestStore gets a length field in
 * bug 2085182.
 */
export const DIGEST_LENGTH = Object.freeze({
  STANDARD: "standard",
  SHORT: "short",
});

/**
 * Memory intents that can back a digest suggestion
 */
export const DIGEST_MEMORY_INTENTS = Object.freeze([
  "Research / Learn",
  "Plan / Organize",
  "Communicate / Share",
  "Monitor / Track",
  "Resume / Revisit",
]);

/**
 * Domains unlikely to have useful content for digests: the ones memory
 * generation already skips, without "www." and deduplicated. Left out of
 * digest suggestion prompts and of report searches.
 */
export const DIGEST_EXCLUDED_DOMAINS = Object.freeze([
  ...new Set(
    [...SEARCH_ENGINE_DOMAINS, ...SKIP_ONLY_DOMAINS].map(domain =>
      domain.replace(/^www\./, "")
    )
  ),
]);

/**
 * How far back a digest's first report searches, since it has no last run.
 */
export const DIGEST_FIRST_RUN_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;
