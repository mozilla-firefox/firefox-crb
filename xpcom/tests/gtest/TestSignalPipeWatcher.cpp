/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include <poll.h>
#include <signal.h>

#include "gtest/gtest.h"
#include "mozilla/ScopeExit.h"
#include "mozilla/SyncRunnable.h"
#include "nsDumpUtils.h"

TEST(SignalPipeWatcher, SignalBeforeStartWatching)
{
  auto* shared = SignalPipeWatcher::GetSingleton();
  RefPtr<SignalPipeWatcher> watcher = new SignalPipeWatcher();
  nsCOMPtr<nsIRunnable> run =
      NS_NewRunnableFunction("TestSignalPipeWatcher", [shared, watcher] {
        struct sigaction previous;
        ASSERT_EQ(0, sigaction(SIGWINCH, nullptr, &previous));

        // Both watchers use the same process-wide write descriptor.
        shared->StopWatching();
        auto restore = mozilla::MakeScopeExit([&] {
          EXPECT_EQ(0, sigaction(SIGWINCH, &previous, nullptr));
          watcher->StopWatching();
          shared->StartWatching();
        });

        static int received;
        received = 0;
        watcher->RegisterCallback(SIGWINCH, [](uint8_t) { ++received; });
        ASSERT_EQ(0, raise(SIGWINCH));
        watcher->StartWatching();
        ASSERT_GE(watcher->mFd, 0);

        auto drain = [&] {
          pollfd fd{watcher->mFd, POLLIN, 0};
          while (poll(&fd, 1, 0) == 1 && (fd.revents & POLLIN)) {
            watcher->OnFileCanReadWithoutBlocking(fd.fd);
          }
        };
        drain();
        EXPECT_EQ(1, received);

        received = 0;
        ASSERT_EQ(0, raise(SIGWINCH));
        drain();
        EXPECT_EQ(1, received);
      });
  ASSERT_EQ(NS_OK, mozilla::SyncRunnable::DispatchToThread(
                       XRE_GetAsyncIOEventTarget(), run.get()));
}
