/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/AvailableMemoryTracker.h"

#if defined(XP_WIN)
#  include <windows.h>
#  include <winternl.h>

#  include "nsIMemoryReporter.h"
#endif

#include "mozilla/Mutex.h"
#include "mozilla/Services.h"
#include "nsIObserver.h"
#include "nsIObserverService.h"
#include "nsIRunnable.h"
#include "nsISupports.h"
#include "nsThreadUtils.h"
#include "nsXULAppAPI.h"

#if defined(MOZ_MEMORY)
#  include "mozmemory.h"
#endif  // MOZ_MEMORY

#if defined(XP_WIN) && defined(MOZ_MEMORY)
#  include <atomic>
#  include <iterator>

#  include "mozilla/ClearOnShutdown.h"
#  include "mozilla/ProfilerMarkers.h"
#  include "mozilla/StaticMutex.h"
#  include "mozilla/StaticPtr.h"
#  include "mozilla/TaskController.h"
#  include "mozilla/TimeStamp.h"
#  include "nsPrintfCString.h"
#endif

using namespace mozilla;

Atomic<uint32_t, MemoryOrdering::Relaxed> sNumLowPhysicalMemEvents;

namespace {

#if defined(XP_WIN)
static int64_t LowMemoryEventsPhysicalDistinguishedAmount() {
  return sNumLowPhysicalMemEvents;
}

class LowEventsReporter final : public nsIMemoryReporter {
  ~LowEventsReporter() = default;

 public:
  NS_DECL_ISUPPORTS

  NS_IMETHOD CollectReports(nsIHandleReportCallback* aHandleReport,
                            nsISupports* aData, bool aAnonymize) override {
    // clang-format off
    MOZ_COLLECT_REPORT(
      "low-memory-events/physical", KIND_OTHER, UNITS_COUNT_CUMULATIVE,
      LowMemoryEventsPhysicalDistinguishedAmount(),
"Number of low-physical-memory events fired since startup. We fire such an "
"event when a windows low memory resource notification is signaled. The "
"machine will start to page if it runs out of physical memory.  This may "
"cause it to run slowly, but it shouldn't cause it to crash.");
    // clang-format on

    return NS_OK;
  }
};

NS_IMPL_ISUPPORTS(LowEventsReporter, nsIMemoryReporter)

#endif  // defined(XP_WIN)

#if defined(XP_WIN) && defined(MOZ_MEMORY)
StaticMutex sCommitConditionMutex;

// Windows sets these kernel events when the system commit charge gets close to
// the commit limit. Every process waits on them on its own and releases its
// spare chunks, so that an allocation that is currently failing and retrying
// in another process can succeed. The lazy purge of a busy arena can stay
// deferred for a long time because it keeps reusing pages within the reuse
// grace period, so at the maximum condition we also purge all dirty pages
// unconditionally.
struct CommitCondition {
  const wchar_t* const mPath;
  const char* const mName;
  const bool mPurgeAll;
  HANDLE mEvent = nullptr;
  HANDLE mWait MOZ_GUARDED_BY(sCommitConditionMutex) = nullptr;
  HANDLE mRearmTimer MOZ_GUARDED_BY(sCommitConditionMutex) = nullptr;
};

// Ordered by severity.
CommitCondition sCommitConditions[] = {
    {.mPath = L"\\KernelObjects\\HighCommitCondition",
     .mName = "HighCommitCondition",
     .mPurgeAll = false},
    {.mPath = L"\\KernelObjects\\MaximumCommitCondition",
     .mName = "MaximumCommitCondition",
     .mPurgeAll = true},
};
CommitCondition& sMaximumCommitCondition = sCommitConditions[1];

std::atomic<void (*)()> sMaximumCommitConditionCallback{nullptr};

// The events stay set as long as the condition holds, so after each release
// we wait a bit before waiting on the event again.
constexpr DWORD kCommitConditionRearmMs = 1000;

void ArmCommitCondition(CommitCondition* aCond)
    MOZ_REQUIRES(sCommitConditionMutex);

void ReduceCommit(const char* aCondition, bool aPurgeAll) {
  TimeStamp start = TimeStamp::Now();
  size_t released = jemalloc_release_spare_chunks();
  if (aPurgeAll) {
    jemalloc_free_dirty_pages();
  }
  if (profiler_is_active_and_unpaused()) {
    PROFILER_MARKER_TEXT(
        "CommitCondition", GCCC,
        MarkerOptions(MarkerThreadId::MainThread(),
                      MarkerTiming::IntervalUntilNowFrom(start)),
        nsPrintfCString("%s: released %zu KiB of spare chunks%s", aCondition,
                        released >> 10,
                        aPurgeAll ? ", purged all dirty pages" : ""));
  }
}

// Main-thread-only arenas (the DOM arenas) can only be touched from the main
// thread, so reduce the commit once more from there, with a task of the
// highest priority.
// The task is allocated once up front, since it is queued when allocations
// are likely to fail.
class ReduceMainThreadCommitTask final : public Task {
 public:
  ReduceMainThreadCommitTask()
      : Task(Kind::MainThreadOnly, EventQueuePriority::Control) {}

  bool GetName(nsACString& aName) override {
    aName.AssignLiteral("ReduceMainThreadCommit");
    return true;
  }

  // Queues the task unless it is already queued. A queued task runs for the
  // most severe condition seen until it runs.
  void MaybeQueue(int32_t aCondIdx) MOZ_REQUIRES(sCommitConditionMutex) {
    MOZ_ASSERT(aCondIdx >= 0 &&
               size_t(aCondIdx) < std::size(sCommitConditions));
    int32_t prev = mCondIdx.load();
    while (prev < aCondIdx && !mCondIdx.compare_exchange_weak(prev, aCondIdx)) {
    }
    if (prev < 0) {
      TaskController::Get()->AddTask(do_AddRef(this));
    }
  }

  TaskResult Run() override {
    int32_t condIdx = mCondIdx.exchange(-1);
    MOZ_ASSERT(condIdx >= 0 && size_t(condIdx) < std::size(sCommitConditions));
    const CommitCondition& cond = sCommitConditions[condIdx];
    ReduceCommit(cond.mName, cond.mPurgeAll);
    return TaskResult::Complete;
  }

 private:
  ~ReduceMainThreadCommitTask() = default;

  std::atomic<int32_t> mCondIdx{-1};
};

// The waits are never unregistered, so the task is dropped at shutdown under
// the lock instead.
StaticRefPtr<ReduceMainThreadCommitTask> sReduceMainThreadCommitTask
    MOZ_GUARDED_BY(sCommitConditionMutex);

void CALLBACK OnCommitConditionRearm(PVOID aParam, BOOLEAN) {
  auto* cond = static_cast<CommitCondition*>(aParam);
  StaticMutexAutoLock lock(sCommitConditionMutex);
  ::DeleteTimerQueueTimer(nullptr, cond->mRearmTimer, nullptr);
  cond->mRearmTimer = nullptr;
  ArmCommitCondition(cond);
}

void CALLBACK OnCommitCondition(PVOID aParam, BOOLEAN) {
  auto* cond = static_cast<CommitCondition*>(aParam);
  ReduceCommit(cond->mName, cond->mPurgeAll);

  {
    StaticMutexAutoLock lock(sCommitConditionMutex);
    // Registered with WT_EXECUTEONLYONCE, so the wait is done. Without a
    // completion event this does not block.
    ::UnregisterWaitEx(cond->mWait, nullptr);
    cond->mWait = nullptr;
    if (sReduceMainThreadCommitTask) {
      sReduceMainThreadCommitTask->MaybeQueue(
          int32_t(cond - std::begin(sCommitConditions)));
    }
    ::CreateTimerQueueTimer(&cond->mRearmTimer, nullptr, OnCommitConditionRearm,
                            cond, kCommitConditionRearmMs, 0,
                            WT_EXECUTEONLYONCE);
  }

  if (cond == &sMaximumCommitCondition) {
    if (auto callback = sMaximumCommitConditionCallback.load()) {
      callback();
    }
  }
}

void ArmCommitCondition(CommitCondition* aCond)
    MOZ_REQUIRES(sCommitConditionMutex) {
  ::RegisterWaitForSingleObject(&aCond->mWait, aCond->mEvent, OnCommitCondition,
                                aCond, INFINITE, WT_EXECUTEONLYONCE);
}

#endif  // defined(XP_WIN) && defined(MOZ_MEMORY)

/**
 * This runnable is executed in response to a memory-pressure event; we spin
 * the event-loop when receiving the memory-pressure event in the hope that
 * other observers will synchronously free some memory that we'll be able to
 * purge here.
 */
class nsJemallocFreeDirtyPagesRunnable final : public Runnable {
  ~nsJemallocFreeDirtyPagesRunnable() = default;

#if defined(XP_WIN)
  void OptimizeSystemHeap();
#endif

 public:
  NS_DECL_NSIRUNNABLE

  nsJemallocFreeDirtyPagesRunnable()
      : Runnable("nsJemallocFreeDirtyPagesRunnable") {}
};

NS_IMETHODIMP
nsJemallocFreeDirtyPagesRunnable::Run() {
  MOZ_ASSERT(NS_IsMainThread());

#if defined(MOZ_MEMORY)
  jemalloc_free_dirty_pages();
#endif

#if defined(XP_WIN)
  OptimizeSystemHeap();
#endif

  return NS_OK;
}

#if defined(XP_WIN)
void nsJemallocFreeDirtyPagesRunnable::OptimizeSystemHeap() {
  HEAP_OPTIMIZE_RESOURCES_INFORMATION heapOptInfo = {
      HEAP_OPTIMIZE_RESOURCES_CURRENT_VERSION};

  ::HeapSetInformation(nullptr, HeapOptimizeResources, &heapOptInfo,
                       sizeof(heapOptInfo));
}
#endif  // defined(XP_WIN)

/**
 * The memory pressure watcher is used for listening to memory-pressure events
 * and reacting upon them. We use one instance per process currently only for
 * cleaning up dirty unused pages held by jemalloc.
 */
class nsMemoryPressureWatcher final : public nsIObserver {
  ~nsMemoryPressureWatcher() = default;

 public:
  NS_DECL_ISUPPORTS
  NS_DECL_NSIOBSERVER

  void Init();
};

NS_IMPL_ISUPPORTS(nsMemoryPressureWatcher, nsIObserver)

/**
 * Initialize and subscribe to the memory-pressure events. We subscribe to the
 * observer service in this method and not in the constructor because we need
 * to hold a strong reference to 'this' before calling the observer service.
 */
void nsMemoryPressureWatcher::Init() {
  nsCOMPtr<nsIObserverService> os = services::GetObserverService();

  if (os) {
    os->AddObserver(this, "memory-pressure", /* ownsWeak */ false);
  }
}

/**
 * Reacts to all types of memory-pressure events, launches a runnable to
 * free dirty pages held by jemalloc.
 */
NS_IMETHODIMP
nsMemoryPressureWatcher::Observe(nsISupports* aSubject, const char* aTopic,
                                 const char16_t* aData) {
  MOZ_ASSERT(!strcmp(aTopic, "memory-pressure"), "Unknown topic");

  nsCOMPtr<nsIRunnable> runnable = new nsJemallocFreeDirtyPagesRunnable();

  NS_DispatchToMainThread(runnable);

  return NS_OK;
}

}  // namespace

namespace mozilla {
namespace AvailableMemoryTracker {

void Init() {
  // The watchers are held alive by the observer service.
  RefPtr watcher = MakeRefPtr<nsMemoryPressureWatcher>();
  watcher->Init();

#if defined(XP_WIN)
  RegisterLowMemoryEventsPhysicalDistinguishedAmount(
      LowMemoryEventsPhysicalDistinguishedAmount);
#endif  // defined(XP_WIN)

  StartCommitConditionWatcher();
}

void OpenCommitConditionEventsEarly() {
#if defined(XP_WIN) && defined(MOZ_MEMORY)
  static bool sOpened = false;
  if (sOpened) {
    return;
  }
  sOpened = true;

  using NtOpenEventFn =
      NTSTATUS(NTAPI*)(PHANDLE, ACCESS_MASK, POBJECT_ATTRIBUTES);
  auto ntOpenEvent = reinterpret_cast<NtOpenEventFn>(
      ::GetProcAddress(::GetModuleHandleW(L"ntdll.dll"), "NtOpenEvent"));
  if (!ntOpenEvent) {
    return;
  }

  for (auto& cond : sCommitConditions) {
    UNICODE_STRING name;
    name.Buffer = const_cast<PWSTR>(cond.mPath);
    name.Length = USHORT(wcslen(cond.mPath) * sizeof(wchar_t));
    name.MaximumLength = name.Length + sizeof(wchar_t);
    OBJECT_ATTRIBUTES attrs;
    InitializeObjectAttributes(&attrs, &name, 0, nullptr, nullptr);
    if (ntOpenEvent(&cond.mEvent, SYNCHRONIZE, &attrs) < 0) {
      cond.mEvent = nullptr;
    }
  }
#endif
}

void StartCommitConditionWatcher() {
#if defined(XP_WIN) && defined(MOZ_MEMORY)
  MOZ_ASSERT(NS_IsMainThread());
  OpenCommitConditionEventsEarly();

  RunOnShutdown(
      [] {
        StaticMutexAutoLock lock(sCommitConditionMutex);
        sReduceMainThreadCommitTask = nullptr;
      },
      ShutdownPhase::XPCOMShutdown);

  StaticMutexAutoLock lock(sCommitConditionMutex);
  MOZ_ASSERT(!sReduceMainThreadCommitTask);
  sReduceMainThreadCommitTask = new ReduceMainThreadCommitTask();
  for (auto& cond : sCommitConditions) {
    if (cond.mEvent) {
      ArmCommitCondition(&cond);
    }
  }
#endif
}

#if defined(XP_WIN)
bool IsMaximumCommitConditionSet() {
#  if defined(MOZ_MEMORY)
  HANDLE event = sMaximumCommitCondition.mEvent;
  return event && ::WaitForSingleObject(event, 0) == WAIT_OBJECT_0;
#  else
  return false;
#  endif
}

void SetMaximumCommitConditionCallback(void (*aCallback)()) {
#  if defined(MOZ_MEMORY)
  sMaximumCommitConditionCallback = aCallback;
#  endif
}
#endif

}  // namespace AvailableMemoryTracker
}  // namespace mozilla
