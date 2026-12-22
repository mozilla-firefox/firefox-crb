/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_ConsoleReportCollector_h
#define mozilla_ConsoleReportCollector_h

#include "mozilla/Mutex.h"
#include "mozilla/Variant.h"
#include "nsIConsoleReportCollector.h"
#include "nsTArray.h"

namespace mozilla {

namespace net {
class ConsoleReportCollected;
}

class ConsoleReportCollector final : public nsIConsoleReportCollector {
 public:
  ConsoleReportCollector() = default;

  void AddConsoleReport(uint32_t aErrorFlags, const nsACString& aCategory,
                        PropertiesFile aPropertiesFile,
                        const nsACString& aSourceFileURI, uint32_t aLineNumber,
                        uint32_t aColumnNumber, const nsACString& aMessageName,
                        const nsTArray<nsString>& aStringParams) override;

  void AddConsoleReport(uint32_t aErrorFlags, const nsACString& aCategory,
                        dom::FluentResourceFile aFile,
                        const nsACString& aSourceFileURI, uint32_t aLineNumber,
                        uint32_t aColumnNumber, const nsACString& aL10nId,
                        const nsTArray<intl::FluentArg>& aArgs) override;

  void FlushReportsToConsole(
      uint64_t aInnerWindowID,
      ReportAction aAction = ReportAction::Forget) override;

  void FlushReportsToConsoleForServiceWorkerScope(
      const nsACString& aScope,
      ReportAction aAction = ReportAction::Forget) override;

  void FlushConsoleReports(
      dom::Document* aDocument,
      ReportAction aAction = ReportAction::Forget) override;

  void FlushConsoleReports(
      nsILoadGroup* aLoadGroup,
      ReportAction aAction = ReportAction::Forget) override;

  void FlushConsoleReports(nsIConsoleReportCollector* aCollector) override;

  void StealConsoleReports(
      nsTArray<net::ConsoleReportCollected>& aReports) override;

  void ClearConsoleReports() override;

 private:
  ~ConsoleReportCollector();

  struct PropertiesMessage {
    PropertiesFile mFile;
    nsCString mMessageName;
    CopyableTArray<nsString> mStringParams;
  };

  struct FluentMessage {
    dom::FluentResourceFile mFile;
    nsCString mL10nId;
    CopyableTArray<intl::FluentArg> mArgs;
  };

  using Message = Variant<PropertiesMessage, FluentMessage>;

  struct PendingReport {
    PendingReport(uint32_t aErrorFlags, const nsACString& aCategory,
                  const nsACString& aSourceFileURI, uint32_t aLineNumber,
                  uint32_t aColumnNumber, Message&& aMessage)
        : mErrorFlags(aErrorFlags),
          mCategory(aCategory),
          mSourceFileURI(aSourceFileURI),
          mLineNumber(aLineNumber),
          mColumnNumber(aColumnNumber),
          mMessage(std::move(aMessage)) {}

    nsresult Localize(nsAString& aResult) const;

    const uint32_t mErrorFlags;
    const nsCString mCategory;
    const nsCString mSourceFileURI;
    const uint32_t mLineNumber;
    const uint32_t mColumnNumber;
    const Message mMessage;
  };

  Mutex mMutex{"mozilla::ConsoleReportCollector"};

  // protected by mMutex
  nsTArray<PendingReport> mPendingReports MOZ_GUARDED_BY(mMutex);

 public:
  NS_DECL_THREADSAFE_ISUPPORTS
};

}  // namespace mozilla

#endif  // mozilla_ConsoleReportCollector_h
