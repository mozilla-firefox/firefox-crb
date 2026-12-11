/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/*
 * Minidump generation for the JS shell and jsapi-tests.
 *
 * The signal handler does as little as possible, since it runs in a process
 * whose heap and locks may be corrupt: it forks with a raw clone syscall, the
 * child execs a fresh copy of the current binary in dumper mode, and the
 * crashing process sends it the crash context over a pipe and waits. The
 * dumper ptrace-attaches to the crashed process and writes the minidump with
 * the Rust minidump writer.
 */

#include "minidump/MinidumpHandler.h"

#include "mozilla/Atomics.h"
#include "mozilla/Sprintf.h"

#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <type_traits>
#include <ucontext.h>
#include <unistd.h>

#if defined(__aarch64__)
#  include <asm/sigcontext.h>
#endif

#include "mozilla/toolkit/crashreporter/rust_minidump_writer_linux_ffi_generated.h"

#include "jsapi.h"

#if defined(__x86_64__) || defined(__i386__)
using FloatState = std::remove_pointer_t<fpregset_t>;
#elif defined(__aarch64__)
using FloatState = struct fpsimd_context;
#else
#  error "JS minidumps are not supported on this architecture"
#endif

static const char kDumperFlag[] = "--internal-minidump-dumper";

namespace {

struct CrashMessage {
  pid_t pid;
  pid_t tid;
  siginfo_t siginfo;
  ucontext_t context;
  FloatState floatState;
};

}  // namespace

static const int kSignals[] = {SIGSEGV, SIGABRT, SIGFPE,
                               SIGILL,  SIGBUS,  SIGTRAP};
static const size_t kNumSignals = sizeof(kSignals) / sizeof(kSignals[0]);
static struct sigaction gOldHandlers[kNumSignals];

// Everything the signal handler needs is set up ahead of time.
static int gPipe[2] = {-1, -1};
static char gExePath[] = "/proc/self/exe";
static char gFdArg[16];
static char* gDumperArgv[] = {gExePath, const_cast<char*>(kDumperFlag), gFdArg,
                              nullptr};
static CrashMessage gMessage;
static mozilla::Atomic<bool> gHandlingCrash;
static char gAltStack[64 * 1024];

static void RestoreHandlers() {
  for (size_t i = 0; i < kNumSignals; i++) {
    if (sigaction(kSignals[i], &gOldHandlers[i], nullptr) == -1) {
      signal(kSignals[i], SIG_DFL);
    }
  }
}

static bool WriteAll(int fd, const void* buf, size_t len) {
  const char* p = static_cast<const char*>(buf);
  while (len > 0) {
    ssize_t n = write(fd, p, len);
    if (n < 0 && errno == EINTR) {
      continue;
    }
    if (n <= 0) {
      return false;
    }
    p += n;
    len -= n;
  }
  return true;
}

static void CaptureCrashContext(siginfo_t* info, void* uc) {
  memset(&gMessage, 0, sizeof(gMessage));
  gMessage.pid = getpid();
  gMessage.tid = pid_t(syscall(SYS_gettid));
  memcpy(&gMessage.siginfo, info, sizeof(siginfo_t));
  memcpy(&gMessage.context, uc, sizeof(ucontext_t));
  ucontext_t* ucp = static_cast<ucontext_t*>(uc);
#if defined(__aarch64__)
  auto* fp =
      reinterpret_cast<struct fpsimd_context*>(&ucp->uc_mcontext.__reserved);
  if (fp->head.magic == FPSIMD_MAGIC) {
    memcpy(&gMessage.floatState, fp, sizeof(gMessage.floatState));
  }
#else
  if (ucp->uc_mcontext.fpregs) {
    memcpy(&gMessage.floatState, ucp->uc_mcontext.fpregs,
           sizeof(gMessage.floatState));
  }
#endif
}

// Runs on the crashing thread, in a compromised process: only
// async-signal-safe calls, and no allocation.
static void GenerateDump(siginfo_t* info, void* uc) {
  CaptureCrashContext(info, uc);

  // A process that changed credentials is not dumpable by default.
  prctl(PR_SET_DUMPABLE, 1, 0, 0, 0);

  // Not fork(): glibc runs atfork handlers that take malloc locks.
  long child = syscall(SYS_clone, SIGCHLD, 0, 0, 0, 0);
  if (child < 0) {
    return;
  }
  if (child == 0) {
    sigset_t unblocked;
    sigemptyset(&unblocked);
    sigprocmask(SIG_SETMASK, &unblocked, nullptr);
    fcntl(gPipe[0], F_SETFD, 0);
    close(gPipe[1]);
    execve(gExePath, gDumperArgv, environ);
    _exit(127);
  }

  prctl(PR_SET_PTRACER, child, 0, 0, 0);
  if (WriteAll(gPipe[1], &gMessage, sizeof(gMessage))) {
    int status;
    while (waitpid(pid_t(child), &status, 0) == -1 && errno == EINTR) {
    }
  } else {
    kill(pid_t(child), SIGKILL);
  }
}

static void SignalHandler(int sig, siginfo_t* info, void* uc) {
  if (gHandlingCrash.exchange(true)) {
    // Another thread is already dumping; the process will be terminated
    // when it is done.
    while (true) {
      pause();
    }
  }

  if (!js::WasIntentionalCrashNoted()) {
    GenerateDump(info, uc);
  }

  RestoreHandlers();

  // Faults retrigger when the handler returns. Signals sent by a process, and
  // SIGABRT and SIGTRAP, must be raised again.
  if (info->si_code <= 0 || sig == SIGABRT || sig == SIGTRAP) {
    if (syscall(SYS_tgkill, getpid(), syscall(SYS_gettid), sig) < 0) {
      _exit(1);
    }
  }
}

static void Install() {
  if (pipe2(gPipe, O_CLOEXEC) != 0) {
    return;
  }
  SprintfLiteral(gFdArg, "%d", gPipe[0]);

  stack_t altStack = {};
  altStack.ss_sp = gAltStack;
  altStack.ss_size = sizeof(gAltStack);
  sigaltstack(&altStack, nullptr);

  struct sigaction sa = {};
  sigemptyset(&sa.sa_mask);
  for (int sig : kSignals) {
    sigaddset(&sa.sa_mask, sig);
  }
  sa.sa_sigaction = SignalHandler;
  sa.sa_flags = SA_ONSTACK | SA_SIGINFO;
  for (size_t i = 0; i < kNumSignals; i++) {
    sigaction(kSignals[i], &sa, &gOldHandlers[i]);
  }
}

static bool ReadAll(int fd, void* buf, size_t len) {
  char* p = static_cast<char*>(buf);
  while (len > 0) {
    ssize_t n = read(fd, p, len);
    if (n < 0 && errno == EINTR) {
      continue;
    }
    if (n <= 0) {
      return false;
    }
    p += n;
    len -= n;
  }
  return true;
}

[[noreturn]] static void RunDumper(const char* fdArg) {
  const char* dir = getenv("JS_MINIDUMP_DIR");
  if (!dir || !*dir) {
    _exit(1);
  }

  CrashMessage msg;
  if (!ReadAll(atoi(fdArg), &msg, sizeof(msg))) {
    fprintf(stderr, "minidump: failed to read crash context\n");
    _exit(1);
  }

  uint8_t id[16] = {};
  int urandom = open("/dev/urandom", O_RDONLY | O_CLOEXEC);
  if (urandom < 0 || !ReadAll(urandom, id, sizeof(id))) {
    memcpy(id, &msg.pid, sizeof(msg.pid));
  }
  char path[4096];
  SprintfLiteral(path,
                 "%s/%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-"
                 "%02x%02x%02x%02x%02x%02x.dmp",
                 dir, id[0], id[1], id[2], id[3], id[4], id[5], id[6], id[7],
                 id[8], id[9], id[10], id[11], id[12], id[13], id[14], id[15]);

  signalfd_siginfo si = {};
  si.ssi_signo = msg.siginfo.si_signo;
  si.ssi_errno = msg.siginfo.si_errno;
  si.ssi_code = msg.siginfo.si_code;
  si.ssi_pid = msg.siginfo.si_pid;
  si.ssi_uid = msg.siginfo.si_uid;
  switch (msg.siginfo.si_signo) {
    case SIGILL:
    case SIGFPE:
    case SIGSEGV:
    case SIGBUS:
      si.ssi_addr = reinterpret_cast<uintptr_t>(msg.siginfo.si_addr);
      break;
  }

  MinidumpWriterContext* writer =
      minidump_writer_create(path, msg.pid, msg.tid, nullptr);
  if (!writer) {
    fprintf(stderr, "minidump: failed to create %s\n", path);
    _exit(1);
  }
  minidump_writer_set_crash_context(
      writer, &msg.context,
      reinterpret_cast<const fpregset_t*>(&msg.floatState), &si);
  if (!minidump_writer_dump(writer, nullptr)) {
    fprintf(stderr, "minidump: failed to write %s\n", path);
    _exit(1);
  }
  _exit(0);
}

void js::minidump::Init(int argc, char** argv) {
  if (argc == 3 && strcmp(argv[1], kDumperFlag) == 0) {
    RunDumper(argv[2]);
  }

  const char* dir = getenv("JS_MINIDUMP_DIR");
  if (dir && *dir) {
    Install();
  }
}
