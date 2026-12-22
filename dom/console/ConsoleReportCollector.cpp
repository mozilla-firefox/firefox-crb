/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/ConsoleReportCollector.h"

#include "ConsoleUtils.h"
#include "mozilla/dom/Document.h"
#include "mozilla/net/NeckoChannelParams.h"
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
  Message message(PropertiesMessage{aPropertiesFile, nsCString(aMessageName),
                                    aStringParams.Clone()});

  MutexAutoLock lock(mMutex);
  mPendingReports.EmplaceBack(aErrorFlags, aCategory, aSourceFileURI,
                              aLineNumber, aColumnNumber, std::move(message));
}

void ConsoleReportCollector::AddConsoleReport(
    uint32_t aErrorFlags, const nsACString& aCategory,
    dom::FluentResourceFile aFile, const nsACString& aSourceFileURI,
    uint32_t aLineNumber, uint32_t aColumnNumber, const nsACString& aL10nId,
    const nsTArray<intl::FluentArg>& aArgs) {
  // any thread
  Message message(FluentMessage{aFile, nsCString(aL10nId), aArgs.Clone()});

  MutexAutoLock lock(mMutex);
  mPendingReports.EmplaceBack(aErrorFlags, aCategory, aSourceFileURI,
                              aLineNumber, aColumnNumber, std::move(message));
}

nsresult ConsoleReportCollector::PendingReport::Localize(
    nsAString& aResult) const {
  return mMessage.match(
      [&](const PropertiesMessage& aMessage) {
        if (!aMessage.mStringParams.IsEmpty()) {
          return nsContentUtils::FormatLocalizedString(
              aMessage.mFile, aMessage.mMessageName.get(),
              aMessage.mStringParams, aResult);
        }
        return nsContentUtils::GetLocalizedString(
            aMessage.mFile, aMessage.mMessageName.get(), aResult);
      },
      [&](const FluentMessage& aMessage) {
        return nsContentUtils::FormatFluentString(
            aMessage.mFile, aMessage.mL10nId, aMessage.mArgs, aResult);
      });
}

void ConsoleReportCollector::FlushReportsToConsole(uint64_t aInnerWindowID,
                                                   ReportAction aAction) {
  nsTArray<PendingReport> reports;

  {
    MutexAutoLock lock(mMutex);
    if (aAction == ReportAction::Forget) {
      reports = std::move(mPendingReports);
    } else {
      reports = mPendingReports.Clone();
    }
  }

  for (uint32_t i = 0; i < reports.Length(); ++i) {
    PendingReport& report = reports[i];

    nsAutoString errorText;
    nsresult rv = report.Localize(errorText);
    if (NS_WARN_IF(NS_FAILED(rv))) {
      continue;
    }

    // It would be nice if we did not have to do this since ReportToConsole()
    // just turns around and converts it back to a spec.
    nsCOMPtr<nsIURI> uri;
    if (!report.mSourceFileURI.IsEmpty()) {
      nsresult rv = NS_NewURI(getter_AddRefs(uri), report.mSourceFileURI);
      if (NS_FAILED(rv)) {
        NS_WARNING(nsPrintfCString("Failed to transform %s to uri",
                                   report.mSourceFileURI.get())
                       .get());
        continue;
      }
    }

    SourceLocation loc{std::move(uri), report.mLineNumber,
                       report.mColumnNumber};

    nsContentUtils::ReportToConsoleByWindowID(
        errorText, report.mErrorFlags, report.mCategory, aInnerWindowID, loc);
  }
}

void ConsoleReportCollector::FlushReportsToConsoleForServiceWorkerScope(
    const nsACString& aScope, ReportAction aAction) {
  nsTArray<PendingReport> reports;

  {
    MutexAutoLock lock(mMutex);
    if (aAction == ReportAction::Forget) {
      reports = std::move(mPendingReports);
    } else {
      reports = mPendingReports.Clone();
    }
  }

  for (uint32_t i = 0; i < reports.Length(); ++i) {
    PendingReport& report = reports[i];

    nsAutoString errorText;
    nsresult rv = report.Localize(errorText);
    if (NS_WARN_IF(NS_FAILED(rv))) {
      continue;
    }

    ConsoleUtils::Level level = ConsoleUtils::eLog;
    switch (report.mErrorFlags) {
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
        NS_ConvertUTF8toUTF16(aScope), errorText, report.mSourceFileURI,
        report.mLineNumber, report.mColumnNumber, level);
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

  nsTArray<PendingReport> reports;

  {
    MutexAutoLock lock(mMutex);
    reports = std::move(mPendingReports);
  }

  for (uint32_t i = 0; i < reports.Length(); ++i) {
    PendingReport& report = reports[i];
    report.mMessage.match(
        [&](const PropertiesMessage& aMessage) {
          aCollector->AddConsoleReport(
              report.mErrorFlags, report.mCategory, aMessage.mFile,
              report.mSourceFileURI, report.mLineNumber, report.mColumnNumber,
              aMessage.mMessageName,
              static_cast<const nsTArray<nsString>&>(aMessage.mStringParams));
        },
        [&](const FluentMessage& aMessage) {
          aCollector->AddConsoleReport(
              report.mErrorFlags, report.mCategory, aMessage.mFile,
              report.mSourceFileURI, report.mLineNumber, report.mColumnNumber,
              aMessage.mL10nId,
              static_cast<const nsTArray<intl::FluentArg>&>(aMessage.mArgs));
        });
  }
}

void ConsoleReportCollector::StealConsoleReports(
    nsTArray<net::ConsoleReportCollected>& aReports) {
  aReports.Clear();

  nsTArray<PendingReport> reports;

  {
    MutexAutoLock lock(mMutex);
    reports = std::move(mPendingReports);
  }

  aReports.SetCapacity(reports.Length());
  for (const PendingReport& report : reports) {
    net::ConsoleReportMessage message = report.mMessage.match(
        [](const PropertiesMessage& aMessage) -> net::ConsoleReportMessage {
          return net::PropertiesConsoleReportMessage(
              aMessage.mFile, aMessage.mMessageName, aMessage.mStringParams);
        },
        [](const FluentMessage& aMessage) -> net::ConsoleReportMessage {
          nsTArray<net::ConsoleReportFluentArg> args(aMessage.mArgs.Length());
          for (const intl::FluentArg& arg : aMessage.mArgs) {
            args.AppendElement(net::ConsoleReportFluentArg(
                arg.mName,
                arg.mValue.match(
                    [](const nsCString& aValue)
                        -> net::ConsoleReportFluentArgValue { return aValue; },
                    [](double aValue) -> net::ConsoleReportFluentArgValue {
                      return aValue;
                    })));
          }
          return net::FluentConsoleReportMessage(
              aMessage.mFile, aMessage.mL10nId, std::move(args));
        });
    aReports.AppendElement(net::ConsoleReportCollected(
        report.mErrorFlags, report.mCategory, report.mSourceFileURI,
        report.mLineNumber, report.mColumnNumber, std::move(message)));
  }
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
        nsTArray<intl::FluentArg> args(fluent.args().Length());
        for (const net::ConsoleReportFluentArg& arg : fluent.args()) {
          const net::ConsoleReportFluentArgValue& value = arg.value();
          if (value.type() == net::ConsoleReportFluentArgValue::TnsCString) {
            args.AppendElement(
                intl::FluentArg(arg.name(), value.get_nsCString()));
          } else {
            args.AppendElement(intl::FluentArg(arg.name(), value.get_double()));
          }
        }
        AddConsoleReport(report.errorFlags(), report.category(),
                         fluent.fluentFile(), report.sourceFileURI(),
                         report.lineNumber(), report.columnNumber(),
                         fluent.l10nId(), args);
        break;
      }
      default:
        MOZ_ASSERT_UNREACHABLE("Unknown console report message type");
    }
  }
}
