/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/*
 * A signal that TSan defers is handled when the interceptor that is running
 * exits. If that is a nested interceptor and the outer one was called from a
 * library listed in a called_from_lib suppression, the handler must still get
 * the synchronization of its semaphore calls. The profiler's suspend and
 * resume handshake relies on that.
 *
 * The sampled thread writes `x`, then calls into the ignored library, which
 * raises the signal and calls strdup (the outer interceptor), whose malloc is
 * the nested one. The handler hands over to the main thread, which reads `x`.
 * Nothing but the handler's semaphores orders the two accesses.
 */

#include <pthread.h>
#include <semaphore.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/syscall.h>
#include <unistd.h>

void raise_signal_and_allocate(int aTid);

static sem_t sMessage2;
static sem_t sMessage3;
static sem_t sMessage4;
static int sX;
static int sDone;

static void Handler(int aSignal, siginfo_t* aInfo, void* aContext) {
  sem_post(&sMessage2);
  while (sem_wait(&sMessage3) == -1) {
  }
  sem_post(&sMessage4);
}

static void* SampledThread(void* aArg) {
  sX = 42;
  int tid = (int)syscall(SYS_gettid);
#ifdef CONTROL
  syscall(SYS_tgkill, getpid(), tid, SIGPROF);
  free(strdup("x"));
#else
  raise_signal_and_allocate(tid);
#endif
  while (!__atomic_load_n(&sDone, __ATOMIC_ACQUIRE)) {
    usleep(1000);
  }
  return NULL;
}

int main(void) {
  struct sigaction action = {0};
  action.sa_sigaction = Handler;
  action.sa_flags = SA_SIGINFO | SA_RESTART;
  sigaction(SIGPROF, &action, NULL);
  sem_init(&sMessage2, 0, 0);
  sem_init(&sMessage3, 0, 0);
  sem_init(&sMessage4, 0, 0);

  pthread_t thread;
  pthread_create(&thread, NULL, SampledThread, NULL);

  while (sem_wait(&sMessage2) == -1) {
  }
  int value = sX;
  (void)value;
  sem_post(&sMessage3);
  while (sem_wait(&sMessage4) == -1) {
  }

  __atomic_store_n(&sDone, 1, __ATOMIC_RELEASE);
  pthread_join(thread, NULL);
  puts("done");
  return 0;
}
