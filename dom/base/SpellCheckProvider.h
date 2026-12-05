/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 sw=2 et tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_SpellCheckProvider_h
#define mozilla_dom_SpellCheckProvider_h

#include "mozilla/MoveOnlyFunction.h"
#include "mozilla/dom/AbortFollower.h"
#include "mozilla/dom/SpellCheckProviderBinding.h"
#include "nsCycleCollectionParticipant.h"
#include "nsString.h"
#include "nsTArray.h"
#include "nsWrapperCache.h"

class nsIGlobalObject;

namespace mozilla::dom {

class Document;
class Element;

// One word that the inline spellchecker sends to a page provided spellchecker.
// The page can set a verdict until the request for the word completes.
class SpellCheckWord final : public nsISupports, public nsWrapperCache {
 public:
  NS_DECL_CYCLE_COLLECTING_ISUPPORTS_FINAL
  NS_DECL_CYCLE_COLLECTION_WRAPPERCACHE_CLASS(SpellCheckWord)

  SpellCheckWord(nsIGlobalObject* aGlobal, const nsAString& aText,
                 const nsAString& aLang, Element* aTarget);

  nsIGlobalObject* GetParentObject() const { return mGlobal; }
  JSObject* WrapObject(JSContext* aCx,
                       JS::Handle<JSObject*> aGivenProto) override;

  void GetText(nsAString& aText) const { aText = mText; }
  void GetLang(nsAString& aLang) const { aLang = mLang; }
  Element* GetTarget() const { return mTarget; }
  void SetVerdict(SpellCheckVerdict aVerdict);

  SpellCheckVerdict Verdict() const { return mVerdict; }
  void MarkFinished() { mFinished = true; }

 private:
  ~SpellCheckWord() = default;

  nsCOMPtr<nsIGlobalObject> mGlobal;
  const nsString mText;
  const nsString mLang;
  RefPtr<Element> mTarget;
  SpellCheckVerdict mVerdict = SpellCheckVerdict::Default;
  bool mFinished = false;
};

// The spellchecker which a document registers with
// Document.registerSpellCheckProvider().
class SpellCheckProvider final : public AbortFollower {
 public:
  NS_DECL_CYCLE_COLLECTING_ISUPPORTS_FINAL
  NS_DECL_CYCLE_COLLECTION_CLASS(SpellCheckProvider)

  using CompletionCallback =
      MoveOnlyFunction<void(const nsTArray<SpellCheckVerdict>&)>;

  SpellCheckProvider(Document* aDocument, SpellCheckCallback& aCallback,
                     nsTArray<nsString>&& aLanguages);

  // Returns true if the provider wants words with language aLang.
  bool HandlesLanguage(const nsAString& aLang) const;

  // Sends aWords to the page. aOnComplete is called once with one verdict for
  // each word when the promise from the page settles. If the page callback
  // fails or the promise is rejected, all verdicts are "default". If the page
  // never settles the promise, aOnComplete is never called. Thus aOnComplete
  // must not keep strong references which can cause a cycle through the page.
  MOZ_CAN_RUN_SCRIPT void Check(nsTArray<RefPtr<SpellCheckWord>>&& aWords,
                                CompletionCallback&& aOnComplete);

  nsIGlobalObject* GetGlobal() const;

  void RunAbortAlgorithm() override;
  void Disconnect();

 private:
  ~SpellCheckProvider() = default;

  RefPtr<Document> mDocument;
  RefPtr<SpellCheckCallback> mCallback;
  const nsTArray<nsString> mLanguages;
};

}  // namespace mozilla::dom

#endif  // mozilla_dom_SpellCheckProvider_h
