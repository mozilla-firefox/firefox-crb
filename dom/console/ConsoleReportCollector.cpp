/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/ConsoleReportCollector.h"

#include "ConsoleUtils.h"
#include "mozilla/dom/Document.h"
#include "nsIScriptError.h"
#include "nsNetUtil.h"

namespace mozilla {

using mozilla::dom::ConsoleUtils;

NS_IMPL_ISUPPORTS(ConsoleReportCollector, nsIConsoleReportCollector)

void ConsoleReportCollector::AddConsoleReport(
    uint32_t aErrorFlags, const nsACString& aCategory,
    PropertiesFile aPropertiesFile, const nsACString& aSourceFileURI,
    uint32_t aLineNumber, uint32_t aColumnNumber,
    const nsACString& aMessageName, const nsTArray<nsString>& aStringParams) {
  // any thread
  net::ConsoleReportCollected report(
      aErrorFlags, nsCString(aCategory), nsCString(aSourceFileURI), aLineNumber,
      aColumnNumber,
      net::PropertiesConsoleReportMessage(
          aPropertiesFile, nsCString(aMessageName), aStringParams));

  MutexAutoLock lock(mMutex);
  mPendingReports.AppendElement(std::move(report));
}

void ConsoleReportCollector::AddConsoleReport(
    uint32_t aErrorFlags, const nsACString& aCategory,
    dom::FluentResourceFile aFile, const nsACString& aSourceFileURI,
    uint32_t aLineNumber, uint32_t aColumnNumber, const nsACString& aL10nId,
    const nsTArray<intl::FluentArg>& aArgs) {
  // any thread
  net::ConsoleReportCollected report(
      aErrorFlags, nsCString(aCategory), nsCString(aSourceFileURI), aLineNumber,
      aColumnNumber,
      net::FluentConsoleReportMessage(aFile, nsCString(aL10nId), aArgs));

  MutexAutoLock lock(mMutex);
  mPendingReports.AppendElement(std::move(report));
}

static nsresult LocalizeMessage(const net::ConsoleReportMessage& aMessage,
                                nsAString& aResult) {
  switch (aMessage.type()) {
    case net::ConsoleReportMessage::TPropertiesConsoleReportMessage: {
      const auto& properties = aMessage.get_PropertiesConsoleReportMessage();
      if (!properties.stringParams().IsEmpty()) {
        return nsContentUtils::FormatLocalizedString(
            properties.propertiesFile(), properties.messageName().get(),
            properties.stringParams(), aResult);
      }
      return nsContentUtils::GetLocalizedString(
          properties.propertiesFile(), properties.messageName().get(), aResult);
    }
    case net::ConsoleReportMessage::TFluentConsoleReportMessage: {
      const auto& fluent = aMessage.get_FluentConsoleReportMessage();
      return nsContentUtils::FormatFluentString(
          fluent.fluentFile(), fluent.l10nId(), fluent.args(), aResult);
    }
    default:
      MOZ_ASSERT_UNREACHABLE("Unknown console report message type");
      return NS_ERROR_UNEXPECTED;
  }
}

void ConsoleReportCollector::FlushReportsToConsole(uint64_t aInnerWindowID,
                                                   ReportAction aAction) {
  nsTArray<net::ConsoleReportCollected> reports;

  {
    MutexAutoLock lock(mMutex);
    if (aAction == ReportAction::Forget) {
      reports = std::move(mPendingReports);
    } else {
      reports = mPendingReports.Clone();
    }
  }

  for (uint32_t i = 0; i < reports.Length(); ++i) {
    const net::ConsoleReportCollected& report = reports[i];

    nsAutoString errorText;
    nsresult rv = LocalizeMessage(report.message(), errorText);
    if (NS_WARN_IF(NS_FAILED(rv))) {
      continue;
    }

    // It would be nice if we did not have to do this since ReportToConsole()
    // just turns around and converts it back to a spec.
    nsCOMPtr<nsIURI> uri;
    if (!report.sourceFileURI().IsEmpty()) {
      nsresult rv = NS_NewURI(getter_AddRefs(uri), report.sourceFileURI());
      if (NS_FAILED(rv)) {
        NS_WARNING(nsPrintfCString("Failed to transform %s to uri",
                                   report.sourceFileURI().get())
                       .get());
        continue;
      }
    }

    SourceLocation loc{std::move(uri), report.lineNumber(),
                       report.columnNumber()};

    nsContentUtils::ReportToConsoleByWindowID(
        errorText, report.errorFlags(), report.category(), aInnerWindowID, loc);
  }
}

void ConsoleReportCollector::FlushReportsToConsoleForServiceWorkerScope(
    const nsACString& aScope, ReportAction aAction) {
  nsTArray<net::ConsoleReportCollected> reports;

  {
    MutexAutoLock lock(mMutex);
    if (aAction == ReportAction::Forget) {
      reports = std::move(mPendingReports);
    } else {
      reports = mPendingReports.Clone();
    }
  }

  for (uint32_t i = 0; i < reports.Length(); ++i) {
    const net::ConsoleReportCollected& report = reports[i];

    nsAutoString errorText;
    nsresult rv = LocalizeMessage(report.message(), errorText);
    if (NS_WARN_IF(NS_FAILED(rv))) {
      continue;
    }

    ConsoleUtils::Level level = ConsoleUtils::eLog;
    switch (report.errorFlags()) {
      case nsIScriptError::errorFlag:
        level = ConsoleUtils::eError;
        break;
      case nsIScriptError::warningFlag:
        level = ConsoleUtils::eWarning;
        break;
      default:
        // default to log otherwise
        break;
    }

    ConsoleUtils::ReportForServiceWorkerScope(
        NS_ConvertUTF8toUTF16(aScope), errorText, report.sourceFileURI(),
        report.lineNumber(), report.columnNumber(), level);
  }
}

void ConsoleReportCollector::FlushConsoleReports(dom::Document* aDocument,
                                                 ReportAction aAction) {
  MOZ_ASSERT(NS_IsMainThread());

  FlushReportsToConsole(aDocument ? aDocument->InnerWindowID() : 0, aAction);
}

void ConsoleReportCollector::FlushConsoleReports(nsILoadGroup* aLoadGroup,
                                                 ReportAction aAction) {
  FlushReportsToConsole(nsContentUtils::GetInnerWindowID(aLoadGroup), aAction);
}

void ConsoleReportCollector::FlushConsoleReports(
    nsIConsoleReportCollector* aCollector) {
  MOZ_ASSERT(aCollector);

  nsTArray<net::ConsoleReportCollected> reports;

  {
    MutexAutoLock lock(mMutex);
    reports = std::move(mPendingReports);
  }

  aCollector->AddCollectedConsoleReports(reports);
}

void ConsoleReportCollector::StealConsoleReports(
    nsTArray<net::ConsoleReportCollected>& aReports) {
  aReports.Clear();

  MutexAutoLock lock(mMutex);
  aReports = std::move(mPendingReports);
}

void ConsoleReportCollector::ClearConsoleReports() {
  MutexAutoLock lock(mMutex);

  mPendingReports.Clear();
}

ConsoleReportCollector::~ConsoleReportCollector() = default;

}  // namespace mozilla

void nsIConsoleReportCollector::AddCollectedConsoleReports(
    const nsTArray<mozilla::net::ConsoleReportCollected>& aReports) {
  using namespace mozilla;

  for (const net::ConsoleReportCollected& report : aReports) {
    const net::ConsoleReportMessage& message = report.message();
    switch (message.type()) {
      case net::ConsoleReportMessage::TPropertiesConsoleReportMessage: {
        const auto& properties = message.get_PropertiesConsoleReportMessage();
        AddConsoleReport(report.errorFlags(), report.category(),
                         properties.propertiesFile(), report.sourceFileURI(),
                         report.lineNumber(), report.columnNumber(),
                         properties.messageName(), properties.stringParams());
        break;
      }
      case net::ConsoleReportMessage::TFluentConsoleReportMessage: {
        const auto& fluent = message.get_FluentConsoleReportMessage();
        AddConsoleReport(report.errorFlags(), report.category(),
                         fluent.fluentFile(), report.sourceFileURI(),
                         report.lineNumber(), report.columnNumber(),
                         fluent.l10nId(), fluent.args());
        break;
      }
      default:
        MOZ_ASSERT_UNREACHABLE("Unknown console report message type");
    }
  }
}
