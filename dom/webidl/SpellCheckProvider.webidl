/* -*- Mode: IDL; tab-width: 2; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Experimental API. There is no specification yet. See
 * https://github.com/whatwg/html/pull/12590 for background.
 */

enum SpellCheckVerdict { "default", "correct", "misspelled" };

[Exposed=Window, SecureContext, Pref="dom.spellcheck_provider.enabled"]
interface SpellCheckWord {
  readonly attribute DOMString text;
  readonly attribute DOMString lang;
  readonly attribute Element? target;
  undefined setVerdict(SpellCheckVerdict verdict);
};

callback SpellCheckCallback =
    Promise<undefined> (sequence<SpellCheckWord> words);

dictionary SpellCheckProviderOptions {
  sequence<DOMString> languages = [];
  AbortSignal signal;
};
