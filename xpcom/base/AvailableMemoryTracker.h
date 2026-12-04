/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_AvailableMemoryTracker_h
#define mozilla_AvailableMemoryTracker_h

namespace mozilla {
namespace AvailableMemoryTracker {

// The AvailableMemoryTracker launches a memory pressure watcher on all
// platforms to react to low-memory situations and on Windows it implements
// the full functionality used to monitor how much memory is available.
//
// Init() requires the observer service to be already available so cannot be
// called too early during initialization.

void Init();

// Opens the Windows commit condition events.
// Called before establishing the sandbox in `XRE_InitChildProcess()`.
void OpenCommitConditionEventsEarly();

// Starts waiting on the commit condition events.
// Called from Init() and NS_InitMinimalXPCOM().
void StartCommitConditionWatcher();

#if defined(XP_WIN)
// Whether the system commit charge is close to the maximum commit limit.
bool IsMaximumCommitConditionSet();

// aCallback is called on a thread owned by Windows, not the main thread, each
// time the maximum commit condition is seen, until it is reset with nullptr.
void SetMaximumCommitConditionCallback(void (*aCallback)());
#endif

}  // namespace AvailableMemoryTracker
}  // namespace mozilla

#endif  // ifndef mozilla_AvailableMemoryTracker_h
