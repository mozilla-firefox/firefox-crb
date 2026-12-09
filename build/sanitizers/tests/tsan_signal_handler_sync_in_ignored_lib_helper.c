/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Built without TSan and named in tsan_signal_handler_sync_in_ignored_lib.supp.
 */

#include <signal.h>
#include <stdlib.h>
#include <string.h>
#include <sys/syscall.h>
#include <unistd.h>

void raise_signal_and_allocate(int aTid) {
  /* The profiler sends SIGPROF from its sampler thread. Sending it to the
   * calling thread instead makes TSan defer the handler until the next
   * interceptor exits: here, the malloc nested in strdup. */
  syscall(SYS_tgkill, getpid(), aTid, SIGPROF);
  free(strdup("x"));
}
