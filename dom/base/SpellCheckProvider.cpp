/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 sw=2 et tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/dom/SpellCheckProvider.h"

#include "mozilla/dom/Document.h"
#include "mozilla/dom/Element.h"
#include "mozilla/dom/Promise.h"
#include "mozilla/dom/PromiseNativeHandler.h"
#include "nsContentUtils.h"
#include "nsIGlobalObject.h"
#include "nsUnicharUtils.h"

namespace mozilla::dom {

NS_IMPL_CYCLE_COLLECTION_WRAPPERCACHE(SpellCheckWord, mGlobal, mTarget)
NS_IMPL_CYCLE_COLLECTING_ADDREF(SpellCheckWord)
NS_IMPL_CYCLE_COLLECTING_RELEASE(SpellCheckWord)
NS_INTERFACE_MAP_BEGIN_CYCLE_COLLECTION(SpellCheckWord)
  NS_WRAPPERCACHE_INTERFACE_MAP_ENTRY
  NS_INTERFACE_MAP_ENTRY(nsISupports)
NS_INTERFACE_MAP_END

SpellCheckWord::SpellCheckWord(nsIGlobalObject* aGlobal, const nsAString& aText,
                               const nsAString& aLang, Element* aTarget)
    : mGlobal(aGlobal), mText(aText), mLang(aLang), mTarget(aTarget) {}

JSObject* SpellCheckWord::WrapObject(JSContext* aCx,
                                     JS::Handle<JSObject*> aGivenProto) {
  return SpellCheckWord_Binding::Wrap(aCx, this, aGivenProto);
}

void SpellCheckWord::SetVerdict(SpellCheckVerdict aVerdict) {
  if (!mFinished) {
    mVerdict = aVerdict;
  }
}

// Waits for the promise which the page callback returns.
class SpellCheckRequest final : public PromiseNativeHandler {
 public:
  NS_DECL_CYCLE_COLLECTING_ISUPPORTS_FINAL
  NS_DECL_CYCLE_COLLECTION_CLASS(SpellCheckRequest)

  SpellCheckRequest(nsTArray<RefPtr<SpellCheckWord>>&& aWords,
                    SpellCheckProvider::CompletionCallback&& aOnComplete)
      : mWords(std::move(aWords)), mOnComplete(std::move(aOnComplete)) {}

  const nsTArray<RefPtr<SpellCheckWord>>& Words() const { return mWords; }

  // If aUseVerdicts is false, all the verdicts are "default".
  void Complete(bool aUseVerdicts) {
    if (!mOnComplete) {
      return;
    }
    nsTArray<SpellCheckVerdict> verdicts(mWords.Length());
    for (SpellCheckWord* word : mWords) {
      word->MarkFinished();
      verdicts.AppendElement(aUseVerdicts ? word->Verdict()
                                          : SpellCheckVerdict::Default);
    }
    mWords.Clear();
    SpellCheckProvider::CompletionCallback onComplete = std::move(mOnComplete);
    mOnComplete = nullptr;
    onComplete(verdicts);
  }

  void ResolvedCallback(JSContext*, JS::Handle<JS::Value>,
                        ErrorResult&) override {
    Complete(true);
  }

  void RejectedCallback(JSContext*, JS::Handle<JS::Value>,
                        ErrorResult&) override {
    Complete(false);
  }

 private:
  ~SpellCheckRequest() = default;

  nsTArray<RefPtr<SpellCheckWord>> mWords;
  SpellCheckProvider::CompletionCallback mOnComplete;
};

NS_IMPL_CYCLE_COLLECTION(SpellCheckRequest, mWords)
NS_IMPL_CYCLE_COLLECTING_ADDREF(SpellCheckRequest)
NS_IMPL_CYCLE_COLLECTING_RELEASE(SpellCheckRequest)
NS_INTERFACE_MAP_BEGIN_CYCLE_COLLECTION(SpellCheckRequest)
  NS_INTERFACE_MAP_ENTRY(nsISupports)
NS_INTERFACE_MAP_END

NS_IMPL_CYCLE_COLLECTION(SpellCheckProvider, mDocument, mCallback)
NS_IMPL_CYCLE_COLLECTING_ADDREF(SpellCheckProvider)
NS_IMPL_CYCLE_COLLECTING_RELEASE(SpellCheckProvider)
NS_INTERFACE_MAP_BEGIN_CYCLE_COLLECTION(SpellCheckProvider)
  NS_INTERFACE_MAP_ENTRY(nsISupports)
NS_INTERFACE_MAP_END

SpellCheckProvider::SpellCheckProvider(Document* aDocument,
                                       SpellCheckCallback& aCallback,
                                       nsTArray<nsString>&& aLanguages)
    : mDocument(aDocument),
      mCallback(&aCallback),
      mLanguages(std::move(aLanguages)) {}

bool SpellCheckProvider::HandlesLanguage(const nsAString& aLang) const {
  if (mLanguages.IsEmpty()) {
    return true;
  }
  for (const nsString& lang : mLanguages) {
    if (lang.IsEmpty() ||
        !StringBeginsWith(aLang, lang, nsCaseInsensitiveStringComparator)) {
      continue;
    }
    if (aLang.Length() == lang.Length() || aLang[lang.Length()] == '-') {
      return true;
    }
  }
  return false;
}

nsIGlobalObject* SpellCheckProvider::GetGlobal() const {
  return mDocument ? mDocument->GetScopeObject() : nullptr;
}

void SpellCheckProvider::Check(nsTArray<RefPtr<SpellCheckWord>>&& aWords,
                               CompletionCallback&& aOnComplete) {
  RefPtr<SpellCheckRequest> request =
      new SpellCheckRequest(std::move(aWords), std::move(aOnComplete));

  if (!mCallback || !mDocument || !mDocument->IsCurrentActiveDocument() ||
      !nsContentUtils::IsSafeToRunScript()) {
    request->Complete(false);
    return;
  }

  Sequence<OwningNonNull<SpellCheckWord>> words;
  for (SpellCheckWord* word : request->Words()) {
    if (!words.AppendElement(*word, fallible)) {
      request->Complete(false);
      return;
    }
  }

  RefPtr<SpellCheckCallback> callback = mCallback;
  IgnoredErrorResult rv;
  RefPtr<Promise> promise = callback->Call(words, rv);
  if (rv.Failed() || !promise) {
    request->Complete(false);
    return;
  }

  promise->AppendNativeHandler(request);
}

void SpellCheckProvider::RunAbortAlgorithm() {
  RefPtr<SpellCheckProvider> kungFuDeathGrip = this;
  if (mDocument) {
    mDocument->UnregisterSpellCheckProvider(this);
  }
  Disconnect();
}

void SpellCheckProvider::Disconnect() {
  Unfollow();
  mCallback = nullptr;
  mDocument = nullptr;
}

}  // namespace mozilla::dom
