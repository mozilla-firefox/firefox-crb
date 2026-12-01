/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include <Cocoa/Cocoa.h>
#include <CoreServices/CoreServices.h>
#include <Security/Security.h>
#include <crt_externs.h>
#include <dirent.h>
#include <dlfcn.h>
#include <fcntl.h>
#include <removefile.h>
#include <signal.h>
#include <stdlib.h>
#include <stdio.h>
#include <spawn.h>
#include <string>
#include <string.h>
#include <sys/clonefile.h>
#include <SystemConfiguration/SystemConfiguration.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/sysctl.h>
#include <unistd.h>
#include "mozilla/Sprintf.h"
#include "readstrings.h"
#include "updatecommon.h"
#include "updatererrors.h"
#include "updaterfileutils_osx.h"
#include "UpdaterCodeSigningRequirements.h"
#import "UpdaterHelperProtocol.h"
#include "UpdaterBuildId.h"
#include "mozilla/HelperMacros.h"
#include <errno.h>
#include <mach-o/getsect.h>
#include <mach-o/ldsyms.h>

// NSXPCConnection exposes the peer's audit token through this property, which
// is not declared in the public SDK headers. The listener delegate checks at
// runtime that the connection responds to it before using it.
@interface NSXPCConnection (PrivateAuditToken)
@property(nonatomic, readonly) audit_token_t auditToken;
@end

#define ARCH_PATH "/usr/bin/arch"
#if defined(__x86_64__)
// Work around the fact that this constant is not available in the macOS SDK
#  define kCFBundleExecutableArchitectureARM64 0x0100000c
#endif

class MacAutoreleasePool {
 public:
  MacAutoreleasePool() { mPool = [[NSAutoreleasePool alloc] init]; }
  ~MacAutoreleasePool() { [mPool release]; }

 private:
  NSAutoreleasePool* mPool;
};

/**
 * Helper to launch macOS tasks via NSTask and wait for the launched task to
 * terminate.
 */
static void LaunchTask(NSString* aPath, NSArray* aArguments) {
  MacAutoreleasePool pool;

  NSTask* task = [[NSTask alloc] init];
  [task setExecutableURL:[NSURL fileURLWithPath:aPath]];
  if (aArguments) {
    [task setArguments:aArguments];
  }
  [task launchAndReturnError:nil];
  [task waitUntilExit];
  [task release];
}

static void RegisterAppWithLaunchServices(NSString* aBundlePath) {
  MacAutoreleasePool pool;

  @try {
    OSStatus status =
        LSRegisterURL((CFURLRef)[NSURL fileURLWithPath:aBundlePath], YES);
    if (status != noErr) {
      NSLog(@"We failed to register the app in the Launch Services database, "
            @"which may lead to a failure to launch the app. Launch path: %@",
            aBundlePath);
    }
  } @catch (NSException* e) {
    NSLog(@"%@: %@", e.name, e.reason);
  }
}

static void StripQuarantineBit(NSString* aBundlePath) {
  MacAutoreleasePool pool;

  NSArray* arguments = @[ @"-dr", @"com.apple.quarantine", aBundlePath ];
  LaunchTask(@"/usr/bin/xattr", arguments);
}

// How long to wait for the process we are replacing to go away before we give
// up and launch anyway.
static const NSTimeInterval kWaitForExitSeconds = 10.0;

// How often to ask Launch Services whether the process is gone yet.
static const useconds_t kWaitForExitPollMicroseconds = 50000;

/**
 * Wait for the process we are replacing to go away.
 *
 * We ask Launch Services rather than looking at the process table because the
 * dock follows the Launch Services registration, which can outlive the process
 * itself for a moment. Re-querying on every pass avoids relying on a run loop
 * to deliver property updates.
 */
static void WaitForAppToTerminate(pid_t aPid, NSTimeInterval aTimeout) {
  NSDate* deadline = [NSDate dateWithTimeIntervalSinceNow:aTimeout];
  while (true) {
    {
      MacAutoreleasePool pool;
      NSRunningApplication* app =
          [NSRunningApplication runningApplicationWithProcessIdentifier:aPid];
      if (!app || [app isTerminated]) {
        return;
      }
      if ([deadline timeIntervalSinceNow] <= 0) {
        NSLog(@"Timed out waiting for pid %d to exit before relaunching.",
              (int)aPid);
        return;
      }
    }
    usleep(kWaitForExitPollMicroseconds);
  }
}

/**
 * While two processes of the same app bundle are registered with macOS at the
 * same time, the second one counts as another instance of the app and is given
 * its own dock tile, which then sticks around in the dock's list of recently
 * used applications. So only ask for a new instance when we have to.
 *
 * We have to whenever any process of this bundle identifier is running, even
 * one running from a different copy of the application. macOS resolves the
 * open by bundle identifier rather than by the path we pass: without the
 * request it hands us that other process, drops the arguments, and the
 * application we were asked to launch never comes up.
 */
static BOOL ShouldCreateNewAppInstance(NSString* aBundlePath) {
  MacAutoreleasePool pool;

  NSString* bundleId = [[NSBundle bundleWithPath:aBundlePath] bundleIdentifier];
  if (!bundleId) {
    return YES;
  }

  return [[NSRunningApplication
             runningApplicationsWithBundleIdentifier:bundleId] count] > 0;
}

void LaunchMacApp(int argc, const char** argv, pid_t aWaitForPid) {
  MacAutoreleasePool pool;

  @try {
    NSString* launchPath = [NSString stringWithUTF8String:argv[0]];
    NSMutableArray* arguments = [NSMutableArray arrayWithCapacity:argc - 1];
    for (int i = 1; i < argc; i++) {
      [arguments addObject:[NSString stringWithUTF8String:argv[i]]];
    }
    if (![launchPath hasSuffix:@".app"]) {
      // We only support launching applications inside .app bundles.
      NSLog(@"The updater attempted to launch an app that was not a .app "
            @"bundle. Please verify launch path: %@",
            launchPath);
      return;
    }

    StripQuarantineBit(launchPath);
    RegisterAppWithLaunchServices(launchPath);

    if (aWaitForPid > 0) {
      WaitForAppToTerminate(aWaitForPid, kWaitForExitSeconds);
    }

    // We use NSWorkspace to register the application into the
    // `TALAppsToRelaunchAtLogin` list and allow for macOS session resume.
    // This API only works with `.app`s.
    __block dispatch_semaphore_t semaphore = dispatch_semaphore_create(0);
    NSWorkspaceOpenConfiguration* config =
        [NSWorkspaceOpenConfiguration configuration];
    [config setArguments:arguments];
    [config setActivates:NO];
    [config setCreatesNewApplicationInstance:ShouldCreateNewAppInstance(
                                                 launchPath)];
    [config setEnvironment:[[NSProcessInfo processInfo] environment]];

    [[NSWorkspace sharedWorkspace]
        openApplicationAtURL:[NSURL fileURLWithPath:launchPath]
               configuration:config
           completionHandler:^(NSRunningApplication* aChild, NSError* aError) {
             if (aError) {
               NSLog(@"launchchild_osx: Failed to run application. Error: %@",
                     aError);
             }
             dispatch_semaphore_signal(semaphore);
           }];

    // We use a semaphore to wait for the application to launch.
    dispatch_semaphore_wait(semaphore, DISPATCH_TIME_FOREVER);
  } @catch (NSException* e) {
    NSLog(@"%@: %@", e.name, e.reason);
  }
}

void LaunchMacPostProcess(const char* aAppBundle) {
  MacAutoreleasePool pool;

  // Launch helper to perform post processing for the update; this is the Mac
  // analogue of LaunchWinPostProcess (PostUpdateWin).
  NSString* iniPath = [NSString stringWithUTF8String:aAppBundle];
  iniPath = [iniPath
      stringByAppendingPathComponent:@"Contents/Resources/updater.ini"];

  NSFileManager* fileManager = [NSFileManager defaultManager];
  if (![fileManager fileExistsAtPath:iniPath]) {
    // the file does not exist; there is nothing to run
    return;
  }

  int readResult;
  mozilla::UniquePtr<char[]> values[2];
  readResult = ReadStrings([iniPath UTF8String], "ExeRelPath\0ExeArg\0", 2,
                           values, "PostUpdateMac");
  if (readResult) {
    return;
  }

  NSString* exeRelPath = [NSString stringWithUTF8String:values[0].get()];
  NSString* exeArg = [NSString stringWithUTF8String:values[1].get()];
  if (!exeArg || !exeRelPath) {
    return;
  }

  // The path must not traverse directories and it must be a relative path.
  if ([exeRelPath isEqualToString:@".."] || [exeRelPath hasPrefix:@"/"] ||
      [exeRelPath hasPrefix:@"../"] || [exeRelPath hasSuffix:@"/.."] ||
      [exeRelPath containsString:@"/../"]) {
    return;
  }

  NSString* exeFullPath = [NSString stringWithUTF8String:aAppBundle];
  exeFullPath = [exeFullPath stringByAppendingPathComponent:exeRelPath];

  mozilla::UniquePtr<char[]> optVal;
  readResult = ReadStrings([iniPath UTF8String], "ExeAsync\0", 1, &optVal,
                           "PostUpdateMac");

  NSTask* task = [[NSTask alloc] init];
  [task setLaunchPath:exeFullPath];
  [task setArguments:[NSArray arrayWithObject:exeArg]];

  // Invoke post-update with a minimal environment to avoid environment
  // variables intended to relaunch Firefox impacting post-update operations, in
  // particular background tasks.  The updater will invoke the callback
  // application with the current (non-minimal) environment.
  //
  // Unlike on Windows, where the run without elevation gets the user's default
  // environment (bug 2078262), this always uses an empty environment.
  [task setEnvironment:@{}];

  [task launch];
  if (!readResult) {
    NSString* exeAsync = [NSString stringWithUTF8String:optVal.get()];
    if ([exeAsync isEqualToString:@"false"]) {
      [task waitUntilExit];
    }
  }
  // ignore the return value of the task, there's nothing we can do with it
  [task release];
}

NSString* GetUpdaterHelperBundleID(void) {
  static NSString* sBundleID = nil;
  static dispatch_once_t sOnce;
  dispatch_once(&sOnce, ^{
    unsigned long size = 0;
    uint8_t* data =
        getsectiondata(&_mh_execute_header, "__TEXT", "__info_plist", &size);
    if (!data || !size) {
      return;
    }
    NSData* plistData = [NSData dataWithBytesNoCopy:data
                                             length:size
                                       freeWhenDone:NO];
    NSDictionary* info = [NSPropertyListSerialization
        propertyListWithData:plistData
                     options:NSPropertyListImmutable
                      format:NULL
                       error:NULL];
    NSString* bundleID = info[@"CFBundleIdentifier"];
    if ([bundleID isKindOfClass:[NSString class]]) {
      sBundleID = [bundleID copy];
    }
  });
  return sBundleID;
}

// State shared between the listener delegate (running on the listener's
// dispatch queue) and the helper's main thread (which blocks in
// ObtainUpdaterArguments until applyUpdate arrives).
static dispatch_semaphore_t gApplyUpdateSemaphore = nullptr;
static NSXPCListener* gUpdaterHelperListener = nil;
// The state below is guarded by gConnectionLock. The helper handles a single
// request and then removes itself. It takes the first applyUpdate it receives,
// or the disconnect of a client that didn't send applyUpdate, whichever comes
// first, and answers every later applyUpdate with
// UpdaterHelperApplyResultBusy.
static bool gHasTakenRequest = false;
// Set when a client asked the helper to remove itself with
// removeHelperWithReply:.
static bool gIsRemovalRequested = false;
// The connection whose applyUpdate the helper took, until it invalidates. The
// main thread uses it to tell whether it has to wait for the client to
// disconnect before exiting.
static NSXPCConnection* gRequestConnection = nil;
// Signaled when gRequestConnection invalidates.
static dispatch_semaphore_t gClientDisconnectedSemaphore = nullptr;
static NSObject* gConnectionLock = nil;
static NSArray<NSString*>* gPendingUpdaterArguments = nil;
// The effective user ID of the client whose applyUpdate the helper took.
static uid_t gClientUid = (uid_t)-1;
static void (^gApplyUpdateReplyBlock)(UpdaterHelperApplyResult) = nil;
// Set under gConnectionLock while selfUpdate runs, and left set once it has
// replaced the binary.
static bool gIsSelfUpdating = false;
// Set once selfUpdate has replaced the on-disk helper binary; the process
// exits when the client confirms it received the reply.
static bool gHelperBinaryReplaced = false;

// How long the helper waits for a request after it has started.
static const int64_t kApplyUpdateWaitSeconds = 60;
// How long the helper handles a request before it ends it.
static const int64_t kMaxRequestSeconds = 10 * 60;

// Set in the unelevated updater from the helper's applyUpdate reply.
static UpdaterHelperApplyResult gApplyUpdateResult =
    UpdaterHelperApplyResultNotRecorded;
static bool gDidHelperReply = false;

bool WasHelperBusy() {
  return gApplyUpdateResult == UpdaterHelperApplyResultBusy ||
         gApplyUpdateResult == UpdaterHelperApplyResultBusyWithSameUpdate;
}

bool WasHelperBusyWithSameUpdate() {
  return gApplyUpdateResult == UpdaterHelperApplyResultBusyWithSameUpdate;
}

bool DidHelperReply() { return gDidHelperReply; }

bool DidHelperRecordStatus() {
  return gApplyUpdateResult == UpdaterHelperApplyResultSucceeded ||
         gApplyUpdateResult == UpdaterHelperApplyResultFailed;
}

// Defined in updater.cpp.
bool DidWriteStatusFile();
int GetPatchDirArgIndex();

// Validates that the audit token represents a process that matches the given
// code-signing requirement string and that has the hard and kill code-signing
// status flags.
static bool ValidatePeerWithRequirement(audit_token_t aToken,
                                        NSString* aRequirementStr) {
  if (!aRequirementStr.length) {
    return false;
  }
  NSData* tokenData = [NSData dataWithBytes:&aToken length:sizeof(aToken)];
  NSDictionary* attrs =
      @{(__bridge NSString*)kSecGuestAttributeAudit : tokenData};
  SecCodeRef code = nullptr;
  if (SecCodeCopyGuestWithAttributes(nullptr, (__bridge CFDictionaryRef)attrs,
                                     kSecCSDefaultFlags,
                                     &code) != errSecSuccess ||
      !code) {
    return false;
  }
  SecRequirementRef req = nullptr;
  bool ok = false;
  if (SecRequirementCreateWithString((__bridge CFStringRef)aRequirementStr,
                                     kSecCSDefaultFlags,
                                     &req) == errSecSuccess &&
      req) {
    ok = (SecCodeCheckValidityWithErrors(code, kSecCSDefaultFlags, req,
                                         nullptr) == errSecSuccess);
    CFRelease(req);
  }
  if (ok) {
    // Refuse a client whose code could be changed while it runs.
    ok = false;
    CFDictionaryRef info = nullptr;
    if (SecCodeCopySigningInformation(code, kSecCSDynamicInformation, &info) ==
            errSecSuccess &&
        info) {
      NSNumber* status = ((
          __bridge NSDictionary*)info)[(__bridge NSString*)kSecCodeInfoStatus];
      ok = (status.unsignedIntValue &
            (kSecCodeStatusHard | kSecCodeStatusKill)) ==
           (kSecCodeStatusHard | kSecCodeStatusKill);
      CFRelease(info);
    }
  }
  CFRelease(code);
  return ok;
}

// The install directory that ValidateAndPinInstallDir resolved and opened, and
// its resolved path.
static int gInstallDirFd = -1;
static char gPinnedInstallDirPath[PATH_MAX];

// Limit on how deep the install directory's tree is walked.
static const int kMaxInstallDirDepth = 128;

// The admin group, which the helper gives write access to the install after an
// update.
static const gid_t kAdminGroup = 80;

// A root-only directory holding a clone of the pinned install directory, and
// the clone's path. The helper checks the clone and applies the update to it,
// so that nobody else can change what it checks or updates, then swaps it into
// the install's place.
static char gInstallCloneDir[PATH_MAX];
static char gInstallClonePath[PATH_MAX];

// Clones the install directory open as aFd, named aName, into a new root-only
// directory. Returns OK or the error to record.
static int CloneInstallDir(int aFd, const char* aName) {
  char tmpDir[PATH_MAX];
  if (confstr(_CS_DARWIN_USER_TEMP_DIR, tmpDir, sizeof(tmpDir)) == 0 ||
      SprintfLiteral(gInstallCloneDir, "%sorg.mozilla.updater.XXXXXX",
                     tmpDir) >= (int)sizeof(gInstallCloneDir) ||
      !mkdtemp(gInstallCloneDir)) {
    gInstallCloneDir[0] = '\0';
    return INVALID_INSTALL_DIR_PATH_ERROR;
  }
  int dirFd =
      open(gInstallCloneDir, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  if (dirFd < 0) {
    return INVALID_INSTALL_DIR_PATH_ERROR;
  }
  int cloneResult = OK;
  if (fclonefileat(aFd, dirFd, aName, CLONE_NOFOLLOW) != 0) {
    cloneResult = errno == EXDEV ? ELEVATED_UPDATE_UNSUPPORTED_VOLUME_ERROR
                                 : INVALID_INSTALL_DIR_PATH_ERROR;
  }
  close(dirFd);
  if (cloneResult == OK &&
      SprintfLiteral(gInstallClonePath, "%s/%s", gInstallCloneDir, aName) >=
          (int)sizeof(gInstallClonePath)) {
    cloneResult = INVALID_INSTALL_DIR_PATH_ERROR;
  }
  return cloneResult;
}

bool GetInstallClonePath(char* aPath, size_t aLength) {
  if (!gInstallClonePath[0] || strlen(gInstallClonePath) >= aLength) {
    return false;
  }
  strlcpy(aPath, gInstallClonePath, aLength);
  return true;
}

bool ReadInstallCloneVersion(std::string& aOut) {
  if (!gInstallClonePath[0]) {
    return false;
  }
  std::string path =
      std::string(gInstallClonePath) + "/Contents/Resources/application.ini";
  FILE* file = fopen(path.c_str(), "r");
  if (!file) {
    return false;
  }
  // The version is the Version key of the [App] section.
  bool isInAppSection = false;
  bool isFound = false;
  char line[1024];
  while (!isFound && fgets(line, sizeof(line), file)) {
    std::string entry(line);
    while (!entry.empty() && (entry.back() == '\n' || entry.back() == '\r')) {
      entry.pop_back();
    }
    if (!entry.empty() && entry[0] == '[') {
      isInAppSection = entry == "[App]";
    } else if (isInAppSection && entry.compare(0, 8, "Version=") == 0) {
      aOut = entry.substr(8);
      isFound = !aOut.empty();
    }
  }
  fclose(file);
  return isFound;
}

bool IsPinnedInstallDirAtPath() {
  struct stat fdStat;
  struct stat pathStat;
  return gInstallDirFd >= 0 && fstat(gInstallDirFd, &fdStat) == 0 &&
         lstat(gPinnedInstallDirPath, &pathStat) == 0 &&
         fdStat.st_dev == pathStat.st_dev && fdStat.st_ino == pathStat.st_ino;
}

// Gives the entries of aDirFd group ownership "admin" and group write
// permission, recursively, and then aDirFd itself unless it is the top. Each
// entry is changed through its own descriptor, and links aren't followed.
static void SetGroupWritableRecursive(int aDirFd, int aDepth) {
  if (aDepth > kMaxInstallDirDepth) {
    return;
  }
  int iterFd =
      openat(aDirFd, ".", O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  if (iterFd < 0) {
    return;
  }
  DIR* dir = fdopendir(iterFd);
  if (!dir) {
    close(iterFd);
    return;
  }
  struct dirent* entry;
  while ((entry = readdir(dir)) != nullptr) {
    const char* name = entry->d_name;
    if (strcmp(name, ".") == 0 || strcmp(name, "..") == 0) {
      continue;
    }
    int fd =
        openat(aDirFd, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
    if (fd < 0) {
      continue;
    }
    struct stat st;
    if (fstat(fd, &st) == 0) {
      if (S_ISDIR(st.st_mode)) {
        SetGroupWritableRecursive(fd, aDepth + 1);
      } else if (S_ISREG(st.st_mode)) {
        fchown(fd, (uid_t)-1, kAdminGroup);
        fchmod(fd, (st.st_mode & 0777) | S_IWGRP);
      }
    }
    close(fd);
  }
  closedir(dir);
  struct stat dirStat;
  if (aDepth > 0 && fstat(aDirFd, &dirStat) == 0) {
    fchown(aDirFd, (uid_t)-1, kAdminGroup);
    fchmod(aDirFd, (dirStat.st_mode & 0777) | S_IWGRP);
  }
}

bool SwapInstallCloneIntoPlace() {
  if (!gInstallClonePath[0] || !IsPinnedInstallDirAtPath()) {
    return false;
  }
  // Give the admin group write access to the updated Contents while only root
  // can reach it, so that admins don't need elevation for the next update.
  int cloneFd =
      open(gInstallClonePath, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  if (cloneFd < 0) {
    return false;
  }
  SetGroupWritableRecursive(cloneFd, 0);
  // App Management on macOS 13 doesn't let the helper replace the app bundle
  // itself, so swap the bundle's Contents directory.
  bool isSwapped = renameatx_np(cloneFd, "Contents", gInstallDirFd, "Contents",
                                RENAME_SWAP) == 0;
  if (isSwapped) {
    struct stat installStat;
    if (fstat(gInstallDirFd, &installStat) == 0) {
      fchown(gInstallDirFd, (uid_t)-1, kAdminGroup);
      fchmod(gInstallDirFd, (installStat.st_mode & 0777) | S_IWGRP);
    }
  } else {
    char message[96];
    SprintfLiteral(message,
                   "Updater helper: couldn't swap the updated Contents into "
                   "place (errno %d).",
                   errno);
    LogToOS(message);
  }
  close(cloneFd);
  return isSwapped;
}

// Checks everything in a bundle, matching `codesign --verify --deep --strict
// --all-architectures -R <requirement>`.
static const SecCSFlags kFullSignatureCheck =
    kSecCSCheckNestedCode | kSecCSStrictValidate | kSecCSRestrictSymlinks |
    kSecCSCheckAllArchitectures;
// Checks the main executable, its code directory and its Info.plist.
static const SecCSFlags kMainExecutableSignatureCheck =
    kSecCSDoNotValidateResources;

// Checks the static code signature of the bundle at aPath against
// aRequirementStr with aFlags. Returns the result, and the error details in
// aErrors when aErrors is not null.
static OSStatus CheckStaticSignature(NSString* aPath, NSString* aRequirementStr,
                                     SecCSFlags aFlags,
                                     CFErrorRef* aErrors = nullptr) {
  SecStaticCodeRef code = nullptr;
  OSStatus status = SecStaticCodeCreateWithPath(
      (__bridge CFURLRef)[NSURL fileURLWithPath:aPath isDirectory:YES],
      kSecCSDefaultFlags, &code);
  if (status != errSecSuccess) {
    return status;
  }
  SecRequirementRef req = nullptr;
  status = SecRequirementCreateWithString((__bridge CFStringRef)aRequirementStr,
                                          kSecCSDefaultFlags, &req);
  if (status == errSecSuccess) {
    status = SecStaticCodeCheckValidityWithErrors(code, aFlags, req, aErrors);
    CFRelease(req);
  }
  CFRelease(code);
  return status;
}

bool ReadInstallMARChannels(std::string& aOut) {
  MacAutoreleasePool pool;

  if (!gInstallClonePath[0]) {
    return false;
  }
  // The clone is in a root-only directory, so the framework checked here is
  // the one that gets loaded.
  NSString* frameworkPath = [[NSString stringWithUTF8String:gInstallClonePath]
      stringByAppendingPathComponent:
          @"Contents/MacOS/updater.app/Contents/Frameworks/"
          @"UpdateSettings.framework"];
  if (CheckStaticSignature(frameworkPath,
                           @MOZ_UPDATER_SMUPDATESETTINGS_REQUIREMENT_STR,
                           kFullSignatureCheck) != errSecSuccess) {
    LogToOS(NS_T("Updater helper: UpdateSettings.framework failed the "
                 "code-signing check."));
    return false;
  }
  NSString* binaryPath =
      [frameworkPath stringByAppendingPathComponent:@"UpdateSettings"];
  void* handle =
      dlopen(binaryPath.fileSystemRepresentation, RTLD_NOW | RTLD_LOCAL);
  if (!handle) {
    LogToOS(NS_T("Updater helper: can't load UpdateSettings.framework."));
    return false;
  }
  using ChannelsFn = NSString* (*)(void);
  ChannelsFn getChannels =
      (ChannelsFn)dlsym(handle, "UpdateSettingsGetAcceptedMARChannels");
  NSString* channels = getChannels ? getChannels() : nil;
  if (channels) {
    aOut = channels.UTF8String;
  } else {
    LogToOS(NS_T("Updater helper: can't read the accepted MAR channels from "
                 "UpdateSettings.framework."));
  }
  dlclose(handle);
  return channels != nil;
}

// Lines that the updater adds to update.status, describing the result of the
// full code-signing check of the directory that it updates. The elevated
// updater refuses an install that fails it, and the unelevated updater only
// reports it.
static std::string gInstallSignatureReport;
static bool gIsInstallSignatureReportTruncated = false;

// Limits on gInstallSignatureReport, so that a bundle with an unexpected number
// of changed files can't make the report grow without bound. Firefox records
// at most 512K characters of file paths, and a few hundred per list are enough
// to tell what changed.
static const size_t kMaxInstallSignatureReportLength = 256 * 1024;
static const size_t kMaxReportedFilesPerList = 300;

static const char* SignatureFailureKind(OSStatus aStatus) {
  switch (aStatus) {
    case errSecCSBadResource:
    case errSecCSResourcesInvalid:
      return "resources";
    case errSecCSUnsealedAppRoot:
      return "unsealed_app_root";
    case errSecCSBadNestedCode:
      return "nested_code";
    case errSecCSSignatureFailed:
      return "signature_invalid";
    case errSecCSReqFailed:
      return "requirement_failed";
    default:
      return "other";
  }
}

// Adds a line to gInstallSignatureReport, unless the report has reached its
// limit, in which case it records that the report was truncated.
static void AppendToInstallSignatureReport(const char* aKey,
                                           const std::string& aValue) {
  static const char kTruncated[] = "signature-check-truncated: true\n";
  std::string line = std::string(aKey) + ": " + aValue + "\n";
  for (char& c : line) {
    if ((c == '\n' || c == '\r') && &c != &line.back()) {
      c = '?';
    }
  }
  if (gIsInstallSignatureReportTruncated) {
    return;
  }
  if (gInstallSignatureReport.size() + line.size() + sizeof(kTruncated) >
      kMaxInstallSignatureReportLength) {
    gInstallSignatureReport += kTruncated;
    gIsInstallSignatureReportTruncated = true;
    return;
  }
  gInstallSignatureReport += line;
}

// Adds the files listed under aKey in aErrorInfo, as paths relative to the root
// of the bundle at aBundlePath.
static void AppendReportedFiles(NSDictionary* aErrorInfo, CFStringRef aKey,
                                const char* aReportKey, NSString* aBundlePath) {
  id files = aErrorInfo[(__bridge NSString*)aKey];
  if (![files isKindOfClass:[NSArray class]]) {
    files = files ? @[ files ] : @[];
  }
  NSString* prefix = [aBundlePath stringByAppendingString:@"/"];
  size_t count = 0;
  for (id file in (NSArray*)files) {
    if (![file isKindOfClass:[NSURL class]]) {
      continue;
    }
    if (++count > kMaxReportedFilesPerList) {
      AppendToInstallSignatureReport("signature-check-truncated", "true");
      break;
    }
    NSString* path = ((NSURL*)file).absoluteURL.path;
    if ([path hasPrefix:prefix]) {
      path = [path substringFromIndex:prefix.length];
    }
    AppendToInstallSignatureReport(aReportKey, path.UTF8String);
  }
}

bool ReportInstallSignatureCheck(const char* aDir, bool aIsElevated) {
  MacAutoreleasePool pool;

  NSString* bundlePath = [NSString stringWithUTF8String:aDir];
  AppendToInstallSignatureReport("signature-check-updater",
                                 aIsElevated ? "elevated" : "unelevated");
  CFErrorRef errors = nullptr;
  OSStatus status = CheckStaticSignature(
      bundlePath, @MOZ_SMAUTHORIZEDCLIENTS_REQUIREMENTS_STR,
      kFullSignatureCheck, &errors);
  if (status == errSecSuccess) {
    AppendToInstallSignatureReport("signature-check", "valid");
    return true;
  }
  AppendToInstallSignatureReport("signature-check",
                                 SignatureFailureKind(status));
  AppendToInstallSignatureReport("signature-check-status",
                                 std::to_string(status));
  if (errors) {
    CFDictionaryRef info = CFErrorCopyUserInfo(errors);
    if (info) {
      NSDictionary* infoDict = (__bridge NSDictionary*)info;
      AppendReportedFiles(infoDict, kSecCFErrorResourceAdded,
                          "signature-check-added", bundlePath);
      AppendReportedFiles(infoDict, kSecCFErrorResourceAltered,
                          "signature-check-altered", bundlePath);
      AppendReportedFiles(infoDict, kSecCFErrorResourceMissing,
                          "signature-check-missing", bundlePath);
      CFRelease(info);
    }
    CFRelease(errors);
  }
  if (!aIsElevated) {
    LogToOS(NS_T("Updater: the install directory failed the full "
                 "code-signing check, which is only reported."));
  }
  return false;
}

const char* GetInstallSignatureReport() {
  return gInstallSignatureReport.c_str();
}

bool GetPinnedInstallDirPath(char* aPath, size_t aLength) {
  if (gInstallDirFd < 0 || strlen(gPinnedInstallDirPath) >= aLength) {
    return false;
  }
  strlcpy(aPath, gPinnedInstallDirPath, aLength);
  return true;
}

int ValidateAndPinInstallDir(const char* aInstallDir) {
  MacAutoreleasePool pool;

  if (gClientUid == (uid_t)-1) {
    LogToOS(NS_T("Updater helper: the client is unknown."));
    return INVALID_INSTALL_DIR_PATH_ERROR;
  }

  // Resolve the path once and keep the directory open.
  char resolved[PATH_MAX];
  if (!realpath(aInstallDir, resolved)) {
    LogToOS(NS_T("Updater helper: can't resolve the install directory."));
    return INVALID_INSTALL_DIR_PATH_ERROR;
  }
  NSString* resolvedPath = [NSString stringWithUTF8String:resolved];
  if (![resolvedPath hasSuffix:@".app"]) {
    LogToOS(NS_T("Updater helper: the install directory isn't an app bundle."));
    return INVALID_INSTALL_DIR_PATH_ERROR;
  }
  int fd = open(resolved, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) {
    LogToOS(NS_T("Updater helper: can't open the install directory."));
    return INVALID_INSTALL_DIR_PATH_ERROR;
  }
  if (!IsOnVolumeHonoringOwnership(fd)) {
    LogToOS(NS_T("Updater helper: the install directory isn't on a volume "
                 "that root mounted with ownership enabled."));
    close(fd);
    return ELEVATED_UPDATE_UNSUPPORTED_VOLUME_ERROR;
  }
  // The helper only updates installs that neither the client nor anyone it
  // doesn't accept can change.
  if (!IsInstallTreeProtected(fd, gClientUid,
                              /* aIsUncheckableRefused = */ true)) {
    LogToOS(NS_T("Updater helper: the client can change the install "
                 "directory."));
    close(fd);
    return ELEVATED_UPDATE_CHANGEABLE_INSTALL_ERROR;
  }
  // The clone has to be on the install's volume, so an install on another
  // volume is refused.
  int cloneResult = CloneInstallDir(
      fd, resolvedPath.lastPathComponent.fileSystemRepresentation);
  if (cloneResult != OK) {
    LogToOS(NS_T("Updater helper: can't clone the install directory."));
    close(fd);
    return cloneResult;
  }
  if (CheckStaticSignature([NSString stringWithUTF8String:gInstallClonePath],
                           @MOZ_SMAUTHORIZEDCLIENTS_REQUIREMENTS_STR,
                           kMainExecutableSignatureCheck) != errSecSuccess) {
    LogToOS(NS_T("Updater helper: the install directory failed the "
                 "code-signing check."));
    close(fd);
    return ELEVATED_UPDATE_SIGNATURE_ERROR;
  }
  // Make sure the path still leads to the directory that was opened.
  struct stat fdStat;
  struct stat pathStat;
  if (fstat(fd, &fdStat) != 0 || lstat(resolved, &pathStat) != 0 ||
      fdStat.st_dev != pathStat.st_dev || fdStat.st_ino != pathStat.st_ino) {
    LogToOS(NS_T("Updater helper: the install directory changed while it was "
                 "opened."));
    close(fd);
    return INVALID_INSTALL_DIR_PATH_ERROR;
  }
  gInstallDirFd = fd;
  strlcpy(gPinnedInstallDirPath, resolved, sizeof(gPinnedInstallDirPath));
  return OK;
}

// Returns whether the applyUpdate arguments are strings that can be converted
// to UTF-8, which is all that a legitimate client sends.
static bool AreValidHelperArguments(NSArray* aArguments) {
  if (![aArguments isKindOfClass:[NSArray class]]) {
    return false;
  }
  for (id argument in aArguments) {
    if (![argument isKindOfClass:[NSString class]] || ![argument UTF8String]) {
      return false;
    }
  }
  return true;
}

@interface UpdaterHelperListenerDelegate
    : NSObject <NSXPCListenerDelegate, UpdaterHelperProtocol>
@end

@implementation UpdaterHelperListenerDelegate

- (BOOL)listener:(NSXPCListener*)listener
    shouldAcceptNewConnection:(NSXPCConnection*)aConn {
  // The unelevated updater that connects is the same signed binary as this
  // privileged helper, so authenticate the peer against the updater's own
  // (SMPrivilegedExecutables) code-signing identity. SMAuthorizedClients
  // identifies the browser for SMJobBless installation, not this XPC peer.
  // On macOS 13 and later, setCodeSigningRequirement: below makes the
  // framework enforce the same requirement on every message. Before that
  // the audit token check is the only peer validation, so refuse the
  // connection if the private property is unavailable.
  bool hasAuditToken = [aConn respondsToSelector:@selector(auditToken)];
  if (hasAuditToken &&
      !ValidatePeerWithRequirement(
          aConn.auditToken,
          @MOZ_UPDATER_SMPRIVILEGEDEXECUTABLE_REQUIREMENT_STR)) {
    LogToOS(NS_T("Updater helper rejecting connection from unauthorized "
                 "client."));
    return NO;
  }
  if (@available(macOS 13.0, *)) {
    [aConn setCodeSigningRequirement:
               @MOZ_UPDATER_SMPRIVILEGEDEXECUTABLE_REQUIREMENT_STR];
  } else if (!hasAuditToken) {
    LogToOS(NS_T("Updater helper rejecting connection: unable to identify "
                 "the connecting process."));
    return NO;
  }
  // Every validated client is accepted, so that a client arriving while the
  // helper handles another request gets UpdaterHelperApplyResultBusy from
  // applyUpdate instead of a failed connection. Connections arrive on parallel
  // queues, so the helper decides which request it takes under
  // gConnectionLock.
  aConn.invalidationHandler = ^{
    bool isRequestConnection = false;
    bool shouldRemoveHelper = false;
    @synchronized(gConnectionLock) {
      if (gRequestConnection == aConn) {
        gRequestConnection = nil;
        isRequestConnection = true;
      } else if (!gHasTakenRequest) {
        // A client that disconnects without having sent applyUpdate ends an
        // idle helper, and removes it if it asked for that.
        gHasTakenRequest = true;
        shouldRemoveHelper = true;
      }
    }
    if (isRequestConnection) {
      dispatch_semaphore_signal(gClientDisconnectedSemaphore);
    }
    if (shouldRemoveHelper) {
      dispatch_semaphore_signal(gApplyUpdateSemaphore);
    }
  };
  NSXPCInterface* exportedInterface =
      [NSXPCInterface interfaceWithProtocol:@protocol(UpdaterHelperProtocol)];
  [exportedInterface setClasses:[NSSet setWithObjects:[NSArray class],
                                                      [NSString class], nil]
                    forSelector:@selector(applyUpdate:reply:)
                  argumentIndex:0
                        ofReply:NO];
  aConn.exportedInterface = exportedInterface;
  aConn.exportedObject = self;
  [aConn resume];
  return YES;
}

- (void)applyUpdate:(NSArray<NSString*>*)aArguments
              reply:(void (^)(UpdaterHelperApplyResult))aReply {
  if (!AreValidHelperArguments(aArguments)) {
    LogToOS(NS_T("Updater helper refusing a request with invalid arguments."));
    aReply(UpdaterHelperApplyResultNotRecorded);
    return;
  }
  bool isBusy;
  bool isSameUpdate = false;
  @synchronized(gConnectionLock) {
    isBusy = gHasTakenRequest;
    if (isBusy) {
      // The patch directory is per user and per installation, so a request
      // for the same one is for the update that the helper is handling.
      NSXPCConnection* conn = [NSXPCConnection currentConnection];
      NSUInteger patchDirIndex = (NSUInteger)GetPatchDirArgIndex();
      isSameUpdate = conn && conn.effectiveUserIdentifier == gClientUid &&
                     gPendingUpdaterArguments.count > patchDirIndex &&
                     aArguments.count > patchDirIndex &&
                     [gPendingUpdaterArguments[patchDirIndex]
                         isEqualToString:aArguments[patchDirIndex]];
    } else {
      gHasTakenRequest = true;
      gRequestConnection = [NSXPCConnection currentConnection];
      if (gRequestConnection) {
        gClientUid = gRequestConnection.effectiveUserIdentifier;
      }
      gPendingUpdaterArguments = [aArguments copy];
      gApplyUpdateReplyBlock = [aReply copy];
    }
  }
  if (isBusy) {
    aReply(isSameUpdate ? UpdaterHelperApplyResultBusyWithSameUpdate
                        : UpdaterHelperApplyResultBusy);
    return;
  }
  dispatch_semaphore_signal(gApplyUpdateSemaphore);
}

- (void)getBuildIDWithReply:(void (^)(NSString*))aReply {
  aReply(@MOZ_STRINGIFY(MOZ_BUILDID));
}

- (void)selfUpdateWithBinaryPath:(NSString*)aNewBinaryPath
                           reply:(void (^)(BOOL, NSString*))aReply {
  NSString* helperPath = [@"/Library/PrivilegedHelperTools/"
      stringByAppendingString:GetUpdaterHelperBundleID()];
  NSString* tempPath = [helperPath stringByAppendingString:@".new"];
  NSFileManager* fm = [NSFileManager defaultManager];

  // Don't replace the binary while this process handles another request.
  @synchronized(gConnectionLock) {
    if (gHasTakenRequest) {
      aReply(NO, @"the helper is handling another request");
      return;
    }
    gHasTakenRequest = true;
    gIsSelfUpdating = true;
  }
  // From here on, a failure lets this client go on to send applyUpdate.
  void (^failSelfUpdate)(NSString*) = ^(NSString* aMessage) {
    @synchronized(gConnectionLock) {
      gHasTakenRequest = false;
      gIsSelfUpdating = false;
    }
    aReply(NO, aMessage);
  };

  // Remove any leftover staging file from a previous failed attempt.
  [fm removeItemAtPath:tempPath error:nil];

  // Stage the caller-supplied binary into the root-only PrivilegedHelperTools
  // directory and validate it there, rather than validating the caller's path
  // and copying it separately. The unelevated caller controls aNewBinaryPath,
  // so a check-then-copy would be a time-of-check/time-of-use hole: the caller
  // could swap in an unsigned binary between the check and the copy. Once the
  // bytes are staged here (root:wheel, in a directory only root can write) the
  // caller can no longer alter what we validate and install.
  NSError* fserror = nil;
  if (![fm copyItemAtPath:aNewBinaryPath toPath:tempPath error:&fserror]) {
    failSelfUpdate([@"copy failed: "
        stringByAppendingString:fserror.localizedDescription]);
    return;
  }

  // copyItemAtPath: preserves symlinks (it copies a link as a link, and the
  // chown/chmod below follow a link to its target). Require the staged item to
  // be a real regular file, so the chown/chmod, the code-signing validation,
  // and the rename all operate on actual bytes inside this root-only directory
  // instead of following a link back out to caller-controlled content.
  struct stat tempStat;
  if (lstat(tempPath.fileSystemRepresentation, &tempStat) != 0 ||
      !S_ISREG(tempStat.st_mode)) {
    [fm removeItemAtPath:tempPath error:nil];
    failSelfUpdate(@"staged binary is not a regular file");
    return;
  }

  // root:wheel (0:0), mode 0555, matching SMJobBless's installed binary.
  if (![fm setAttributes:@{
        NSFileOwnerAccountID : @0,
        NSFileGroupOwnerAccountID : @0,
        NSFilePosixPermissions : @(0555)
      }
            ofItemAtPath:tempPath
                   error:&fserror]) {
    [fm removeItemAtPath:tempPath error:nil];
    failSelfUpdate([@"chown/chmod failed: "
        stringByAppendingString:fserror.localizedDescription]);
    return;
  }

  // Validate the staged copy against the helper's own SMPrivilegedExecutables
  // requirement. This is the same identity check SMJobBless makes at install
  // time, so a passing validation guarantees the binary is signed by the same
  // authority as the helper already on disk.
  NSURL* url = [NSURL fileURLWithPath:tempPath];
  SecStaticCodeRef code = nullptr;
  if (SecStaticCodeCreateWithPath((__bridge CFURLRef)url, kSecCSDefaultFlags,
                                  &code) != errSecSuccess ||
      !code) {
    [fm removeItemAtPath:tempPath error:nil];
    failSelfUpdate(@"failed to create static code reference for new binary");
    return;
  }
  SecRequirementRef req = nullptr;
  if (SecRequirementCreateWithString(
          (__bridge CFStringRef)
              @MOZ_UPDATER_SMPRIVILEGEDEXECUTABLE_REQUIREMENT_STR,
          kSecCSDefaultFlags, &req) != errSecSuccess ||
      !req) {
    CFRelease(code);
    [fm removeItemAtPath:tempPath error:nil];
    failSelfUpdate(@"failed to create requirement for new binary validation");
    return;
  }
  OSStatus status = SecStaticCodeCheckValidityWithErrors(
      code, kSecCSDefaultFlags, req, nullptr);
  CFRelease(req);
  if (status != errSecSuccess) {
    CFRelease(code);
    [fm removeItemAtPath:tempPath error:nil];
    failSelfUpdate([NSString
        stringWithFormat:@"new binary failed code-signing requirement "
                         @"(SecStaticCodeCheckValidityWithErrors=%d)",
                         (int)status]);
    return;
  }

  // Refuse to replace the helper with an older build.
  bool candidateIsOlderOrUnknown = true;
  CFDictionaryRef signingInfo = nullptr;
  if (SecCodeCopySigningInformation(code, kSecCSSigningInformation,
                                    &signingInfo) == errSecSuccess &&
      signingInfo) {
    NSDictionary* infoPlist = (__bridge NSDictionary*)CFDictionaryGetValue(
        signingInfo, kSecCodeInfoPList);
    id candidateBuildID = infoPlist[@"MozUpdaterBuildID"];
    if ([candidateBuildID isKindOfClass:[NSString class]] &&
        [(NSString*)candidateBuildID compare:@MOZ_STRINGIFY(MOZ_BUILDID)] !=
            NSOrderedAscending) {
      candidateIsOlderOrUnknown = false;
    }
    CFRelease(signingInfo);
  }
  CFRelease(code);
  if (candidateIsOlderOrUnknown) {
    [fm removeItemAtPath:tempPath error:nil];
    failSelfUpdate(@"refusing to replace the helper with an older build");
    return;
  }

  // POSIX rename is atomic on the same filesystem; this is the moment the
  // canonical helper binary flips from old to new.
  if (rename(tempPath.fileSystemRepresentation,
             helperPath.fileSystemRepresentation) != 0) {
    int err = errno;
    [fm removeItemAtPath:tempPath error:nil];
    failSelfUpdate(
        [NSString stringWithFormat:@"rename failed: %s", strerror(err)]);
    return;
  }

  // The exit that lets launchd respawn the daemon from the new binary waits
  // for selfUpdateReplyReceived: invoking the reply block only queues the
  // reply, and exiting right away could discard it before the client has
  // read it.
  @synchronized(gConnectionLock) {
    gHelperBinaryReplaced = true;
  }
  aReply(YES, nil);
}

- (void)selfUpdateReplyReceived {
  bool isBinaryReplaced;
  @synchronized(gConnectionLock) {
    isBinaryReplaced = gHelperBinaryReplaced;
  }
  if (isBinaryReplaced) {
    exit(0);
  }
}

- (void)removeHelperWithReply:(void (^)(void))aReply {
  // When this client disconnects, the connection's invalidation handler wakes
  // the main thread, which then removes the helper.
  @synchronized(gConnectionLock) {
    gIsRemovalRequested = true;
  }
  aReply();
}

@end

// Forward declarations.
[[noreturn]] void CleanupElevatedMacUpdate(bool aFailureOccurred);

// The helper bundle id is "<browser-bundle-id>.updater". Strip the
// ".updater" suffix to get the bundle id we expect a paired Firefox
// installation to advertise.
static NSString* GetAssociatedBrowserBundleID() {
  NSString* helperBundleID = GetUpdaterHelperBundleID();
  if (![helperBundleID hasSuffix:@".updater"]) {
    return nil;
  }
  return [helperBundleID
      substringToIndex:helperBundleID.length - @".updater".length];
}

// Returns true when a Firefox installation matching this helper's edition
// is present and validly signed by the same authority that signed the
// helper. Used to detect orphaned helpers (Firefox uninstalled without
// going through an update) so they can self-clean. Every copy Launch Services
// knows for the bundle id is considered, since the helper serves all installs
// of its edition.
static bool ValidateAssociatedFirefoxInstallation() {
  NSString* browserBundleID = GetAssociatedBrowserBundleID();
  if (!browserBundleID) {
    return false;
  }
  CFArrayRef appURLs = LSCopyApplicationURLsForBundleIdentifier(
      (__bridge CFStringRef)browserBundleID, nullptr);
  if (!appURLs) {
    return false;
  }
  bool found = false;
  for (NSURL* appURL in (__bridge NSArray*)appURLs) {
    if (CheckStaticSignature(appURL.path,
                             @MOZ_SMAUTHORIZEDCLIENTS_REQUIREMENTS_STR,
                             kMainExecutableSignatureCheck) == errSecSuccess) {
      found = true;
      break;
    }
  }
  CFRelease(appURLs);
  return found;
}

// Path of the persisted consecutive-validation-failure counter. Kept in
// /Library/PrivilegedHelperTools next to the helper it belongs to, so that
// only root can write the value the self-uninstall decision reads and so the
// uninstall path clears helper state from a single directory. The leading dot
// keeps it out of the way of anyone looking at that directory's contents.
static NSString* ValidationFailureCountPath() {
  return [[@"/Library/PrivilegedHelperTools/."
      stringByAppendingString:GetUpdaterHelperBundleID()]
      stringByAppendingString:@".validation-failures"];
}

// Clears the consecutive-validation-failure counter after a successful
// validation.
static void ResetValidationFailureCount() {
  [[NSFileManager defaultManager] removeItemAtPath:ValidationFailureCountPath()
                                             error:nil];
}

// Increments the persisted consecutive-validation-failure counter and returns
// true once it reaches the uninstall threshold. Fails safe: any read/write
// problem returns false, so a transient error can never trigger an uninstall.
static bool RecordAndCheckValidationFailureExceeded() {
  static const NSInteger kMaxConsecutiveFailures = 3;
  NSString* path = ValidationFailureCountPath();
  NSInteger count = 0;
  NSString* existing = [NSString stringWithContentsOfFile:path
                                                 encoding:NSUTF8StringEncoding
                                                    error:nil];
  if (existing) {
    count = existing.integerValue;
  }
  if (count < 0) {
    count = 0;
  }
  count += 1;
  if (![[NSString stringWithFormat:@"%ld", (long)count]
          writeToFile:path
           atomically:YES
             encoding:NSUTF8StringEncoding
                error:nil]) {
    return false;
  }
  return count >= kMaxConsecutiveFailures;
}

// Removes the privileged helper binary, its launchd plist, the failure
// counter, and unloads the daemon. The launchctl remove call terminates the
// current process.
static void UninstallOrphanedHelper() {
  MacAutoreleasePool pool;

  NSString* helperPath = [@"/Library/PrivilegedHelperTools/"
      stringByAppendingString:GetUpdaterHelperBundleID()];
  NSString* daemonPath =
      [NSString stringWithFormat:@"/Library/LaunchDaemons/%@.plist",
                                 GetUpdaterHelperBundleID()];
  NSFileManager* fm = [NSFileManager defaultManager];
  [fm removeItemAtPath:helperPath error:nil];
  [fm removeItemAtPath:daemonPath error:nil];
  [fm removeItemAtPath:ValidationFailureCountPath() error:nil];

  // Terminates the current process via launchctl remove.
  LaunchTask(@"/bin/launchctl", @[ @"remove", GetUpdaterHelperBundleID() ]);
}

// Note: Caller is responsible for freeing aArgv.
bool ObtainUpdaterArguments(int* aArgc, char*** aArgv,
                            MARChannelStringTable* aMARStrings) {
  MacAutoreleasePool pool;

  gApplyUpdateSemaphore = dispatch_semaphore_create(0);
  gClientDisconnectedSemaphore = dispatch_semaphore_create(0);
  gConnectionLock = [[NSObject alloc] init];
  UpdaterHelperListenerDelegate* delegate =
      [[UpdaterHelperListenerDelegate alloc] init];
  gUpdaterHelperListener = [[NSXPCListener alloc]
      initWithMachServiceName:GetUpdaterHelperBundleID()];
  gUpdaterHelperListener.delegate = delegate;
  [gUpdaterHelperListener resume];

  // Wait for the unelevated updater to send applyUpdate, and exit if no
  // request arrives in time. Keep waiting while a selfUpdate is replacing the
  // binary, and exit once it has, since the client goes on with the new one.
  while (dispatch_semaphore_wait(
             gApplyUpdateSemaphore,
             dispatch_time(DISPATCH_TIME_NOW,
                           kApplyUpdateWaitSeconds * NSEC_PER_SEC)) != 0) {
    bool isSelfUpdating;
    bool isBinaryReplaced;
    bool isIdle = false;
    @synchronized(gConnectionLock) {
      isSelfUpdating = gIsSelfUpdating;
      isBinaryReplaced = gHelperBinaryReplaced;
      if (!isSelfUpdating) {
        isIdle = !gHasTakenRequest;
        // From here on, applyUpdate replies UpdaterHelperApplyResultBusy, so
        // the validation below can't interrupt an update.
        gHasTakenRequest = true;
      }
    }
    if (isBinaryReplaced) {
      exit(0);
    }
    if (isSelfUpdating) {
      continue;
    }
    // launchd also starts the helper once a day (StartInterval). Without a
    // request, check that the Firefox it belongs to is still installed.
    // Self-uninstall only after several consecutive failures to locate a
    // validly-signed associated Firefox, because that lookup is unreliable
    // from a GUI-less root daemon and a single transient miss must never
    // destroy a valid helper.
    if (isIdle) {
      if (ValidateAssociatedFirefoxInstallation()) {
        ResetValidationFailureCount();
      } else if (RecordAndCheckValidationFailureExceeded()) {
        UninstallOrphanedHelper();
      }
    }
    break;
  }

  NSArray<NSString*>* arguments;
  @synchronized(gConnectionLock) {
    arguments = gPendingUpdaterArguments;
  }
  if (!arguments) {
    CleanupElevatedMacUpdate(true);
  }

  *aArgc = (int)arguments.count;
  char** tempArgv = (char**)malloc(sizeof(char*) * (*aArgc));
  for (int i = 0; i < *aArgc; i++) {
    const char* utf8Arg = arguments[i].UTF8String;
    size_t argLen = strlen(utf8Arg) + 1;
    tempArgv[i] = (char*)malloc(argLen);
    memcpy(tempArgv[i], utf8Arg, argLen);
  }
  *aArgv = tempArgv;

  // aMARStrings stays empty: the elevated updater reads the accepted MAR
  // channels from the install directory that it updates.

  // The installation only changes when the updated clone is swapped in, so a
  // request that takes too long can be ended without leaving it half updated.
  // Ending it keeps a helper that hangs from turning every later request away
  // as busy.
  dispatch_after(
      dispatch_time(DISPATCH_TIME_NOW, kMaxRequestSeconds * NSEC_PER_SEC),
      dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        LogToOS(NS_T("Updater helper: ending a request that took too long."));
        // Without a reply, the client records
        // ELEVATED_UPDATE_HELPER_LOST_ERROR.
        void (^reply)(UpdaterHelperApplyResult) = nil;
        @synchronized(gConnectionLock) {
          reply = gApplyUpdateReplyBlock;
          gApplyUpdateReplyBlock = nil;
        }
        [reply release];
        CleanupElevatedMacUpdate(true);
      });

  // Installing the helper again sends this process SIGTERM, followed by SIGKILL
  // after the plist's ExitTimeOut. Ignore SIGTERM from here on, so that an
  // update in progress gets that long to finish instead of stopping halfway.
  signal(SIGTERM, SIG_IGN);
  // Firefox checks this file before it installs the helper again, because
  // installing it stops the running helper.
  int pidFd =
      open(GetUpdaterHelperPidFilePath(GetUpdaterHelperBundleID().UTF8String)
               .c_str(),
           O_WRONLY | O_CREAT | O_TRUNC | O_NOFOLLOW | O_CLOEXEC, 0644);
  if (pidFd >= 0) {
    dprintf(pidFd, "%d\n", getpid());
    close(pidFd);
  }
  return true;
}

void CleanupElevatedMacUpdate(bool aFailureOccurred) {
  MacAutoreleasePool pool;

  void (^reply)(UpdaterHelperApplyResult) = nil;
  @synchronized(gConnectionLock) {
    reply = gApplyUpdateReplyBlock;
    gApplyUpdateReplyBlock = nil;
  }
  if (reply) {
    // A request that stops before this process wrote a status leaves the
    // client to record ELEVATION_CANCELED.
    if (!DidWriteStatusFile()) {
      reply(UpdaterHelperApplyResultNotRecorded);
    } else if (aFailureOccurred) {
      reply(UpdaterHelperApplyResultFailed);
    } else {
      reply(UpdaterHelperApplyResultSucceeded);
    }
    [reply release];
  }

  // Before returning, wait for the client to disconnect. On macOS 13 and
  // later the client checks the code signature of the process that sent the
  // reply, and that check fails once this process has exited. The client
  // invalidates the connection after its synchronous applyUpdate call has
  // returned. The wait is bounded so a client that dies without invalidating
  // cannot keep the helper resident.
  bool clientConnected;
  @synchronized(gConnectionLock) {
    clientConnected = (gRequestConnection != nil);
  }
  if (clientConnected &&
      dispatch_semaphore_wait(
          gClientDisconnectedSemaphore,
          dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_SEC)) != 0) {
    LogToOS(NS_T("Updater helper: timed out waiting for the client to "
                 "disconnect after the applyUpdate reply."));
  }

  if (gInstallCloneDir[0]) {
    removefile(gInstallCloneDir, nullptr, REMOVEFILE_RECURSIVE);
  }
  signal(SIGTERM, SIG_DFL);
  unlink(GetUpdaterHelperPidFilePath(GetUpdaterHelperBundleID().UTF8String)
             .c_str());

  // The helper persists across updates, so that later updates reach it
  // without SMJobBless and its authentication prompt. launchd starts it again
  // for the next connection. It only removes itself when a client asked for
  // that.
  bool isRemovalRequested;
  @synchronized(gConnectionLock) {
    isRemovalRequested = gIsRemovalRequested;
  }
  if (!isRemovalRequested) {
    exit(aFailureOccurred ? 1 : 0);
  }
  NSString* helperPath = [@"/Library/PrivilegedHelperTools/"
      stringByAppendingString:GetUpdaterHelperBundleID()];
  NSString* daemonPath =
      [NSString stringWithFormat:@"/Library/LaunchDaemons/%@.plist",
                                 GetUpdaterHelperBundleID()];
  NSFileManager* manager = [NSFileManager defaultManager];
  [manager removeItemAtPath:helperPath error:nil];
  [manager removeItemAtPath:daemonPath error:nil];
  // The following call will terminate the current process.
  LaunchTask(@"/bin/launchctl", @[ @"remove", GetUpdaterHelperBundleID() ]);
  exit(aFailureOccurred ? 1 : 0);
}

// Returns a resumed connection to the privileged helper, or nil. The caller
// owns the returned connection.
static NSXPCConnection* CreateHelperConnection() {
  NSXPCConnection* connection = [[NSXPCConnection alloc]
      initWithMachServiceName:GetUpdaterHelperBundleID()
                      options:NSXPCConnectionPrivileged];
  if (!connection) {
    return nil;
  }
  // On macOS 13 and later the framework itself rejects messages whose peer
  // doesn't satisfy this requirement, every message included. Before macOS 13
  // we rely on launchd's system-domain mach service exclusivity: only a daemon
  // loaded by `launchctl bootstrap system` (which SMJobBless does, after
  // kernel-validated code-signing) can claim this mach service name, so a
  // non-admin attacker cannot impersonate the helper.
  if (@available(macOS 13.0, *)) {
    [connection setCodeSigningRequirement:
                    @MOZ_UPDATER_SMPRIVILEGEDEXECUTABLE_REQUIREMENT_STR];
  }
  connection.remoteObjectInterface =
      [NSXPCInterface interfaceWithProtocol:@protocol(UpdaterHelperProtocol)];
  [connection resume];
  return connection;
}

// Probes the helper for its build id. Returns nil on RPC error, which the
// caller should treat as "old helper, skip self-update and proceed
// best-effort". Returns an autoreleased build id string on success.
static NSString* ProbeHelperBuildID(NSXPCConnection* aConnection) {
  __block NSString* buildID = nil;
  id<UpdaterHelperProtocol> proxy = [aConnection
      synchronousRemoteObjectProxyWithErrorHandler:^(NSError* error) {
        LogToOS(
            [NSString
                stringWithFormat:@"Updater client: getBuildID error: %@ %ld",
                                 error.domain, (long)error.code]
                .UTF8String);
      }];
  [proxy getBuildIDWithReply:^(NSString* version) {
    buildID = [[version copy] autorelease];
  }];
  return buildID;
}

// Asks the helper to replace its on-disk binary with the file at
// aNewBinaryPath. Returns true on success, after telling the helper that the
// reply arrived, which makes it exit. The caller has to wait for the
// connection's interruption before sending anything else on it.
static bool RequestHelperSelfUpdate(NSXPCConnection* aConnection,
                                    NSString* aNewBinaryPath) {
  __block bool ok = false;
  id<UpdaterHelperProtocol> proxy = [aConnection
      synchronousRemoteObjectProxyWithErrorHandler:^(NSError* error) {
        LogToOS(
            [NSString
                stringWithFormat:@"Updater client: selfUpdate error: %@ %ld",
                                 error.domain, (long)error.code]
                .UTF8String);
      }];
  [proxy selfUpdateWithBinaryPath:aNewBinaryPath
                            reply:^(BOOL success, NSString* errorMessage) {
                              ok = success;
                              if (!success) {
                                LogToOS(
                                    [NSString stringWithFormat:
                                                  @"Updater client: selfUpdate "
                                                  @"failed: %@",
                                                  errorMessage]
                                        .UTF8String);
                              }
                            }];
  if (ok) {
    [[aConnection remoteObjectProxy] selfUpdateReplyReceived];
  }
  return ok;
}

bool ServeElevatedUpdate(int aArgc, const char** aArgv) {
  MacAutoreleasePool pool;

  NSMutableArray<NSString*>* updaterArguments =
      [NSMutableArray arrayWithCapacity:aArgc];
  for (int i = 0; i < aArgc; i++) {
    [updaterArguments addObject:[NSString stringWithUTF8String:aArgv[i]]];
  }

  NSXPCConnection* connection = CreateHelperConnection();
  if (!connection) {
    return false;
  }
  // Self-update probe: ask the helper for its MOZ_BUILDID. If it differs
  // from ours, hand the helper our own binary as the replacement and wait
  // for it to swap and exit. A stale-but-present helper that doesn't
  // implement getBuildID (RPC errors out, returns nil) is left in place
  // and we proceed best-effort to applyUpdate; applyUpdate's protocol is
  // stable, so the existing helper can still service the update even if
  // it predates this self-update mechanism.
  NSString* helperBuildID = ProbeHelperBuildID(connection);
  if (helperBuildID &&
      ![helperBuildID isEqualToString:@MOZ_STRINGIFY(MOZ_BUILDID)]) {
    NSString* myBinaryPath = [NSString stringWithUTF8String:aArgv[0]];
    // The helper exits once it hears that the selfUpdate reply arrived, and
    // until it is gone launchd still hands this service's messages to the
    // exiting process, which would turn a fresh connection away as
    // concurrent. Wait for the interruption its exit raises on this
    // connection instead. The connection stays usable afterwards, and the
    // next message demand-launches the daemon from the replaced binary.
    dispatch_semaphore_t helperExited = dispatch_semaphore_create(0);
    connection.interruptionHandler = ^{
      dispatch_semaphore_signal(helperExited);
    };
    if (RequestHelperSelfUpdate(connection, myBinaryPath) &&
        dispatch_semaphore_wait(
            helperExited,
            dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_SEC)) != 0) {
      NSLog(@"Updater client: helper still running after selfUpdate; "
            @"continuing against it.");
    }
    connection.interruptionHandler = nil;
    // If selfUpdate failed, we proceed against the existing (stale)
    // helper rather than failing outright; applyUpdate is protocol-
    // stable and a self-update-capable helper will pick up the new
    // binary on its next attempt.
  }

  __block bool didSucceed = false;
  // A synchronous proxy blocks this thread until either the reply block or the
  // error handler has run, and exactly one of the two always runs, so the
  // applyUpdate result is readable as soon as the send returns.
  id<UpdaterHelperProtocol> proxy = [connection
      synchronousRemoteObjectProxyWithErrorHandler:^(NSError* error) {
        LogToOS([NSString stringWithFormat:@"Updater client XPC error: %@ %ld",
                                           error.domain, (long)error.code]
                    .UTF8String);
      }];

  [proxy applyUpdate:updaterArguments
               reply:^(UpdaterHelperApplyResult aResult) {
                 gDidHelperReply = true;
                 gApplyUpdateResult = aResult;
                 didSucceed = (aResult == UpdaterHelperApplyResultSucceeded);
               }];

  [connection invalidate];
  [connection release];
  return didSucceed;
}

void RemoveLeftoverHelper() {
  MacAutoreleasePool pool;

  NSXPCConnection* connection = CreateHelperConnection();
  if (!connection) {
    return;
  }
  // Usually no helper is registered, and the connection fails right away. The
  // wait is bounded so that a helper that never replies can't keep Firefox
  // from being relaunched.
  // The blocks can still run after this function returns.
  dispatch_semaphore_t done = dispatch_semaphore_create(0);
  id<UpdaterHelperProtocol> proxy =
      [connection remoteObjectProxyWithErrorHandler:^(NSError*) {
        dispatch_semaphore_signal(done);
      }];
  [proxy removeHelperWithReply:^{
    LogToOS(NS_T("A leftover helper acknowledged the removal request"));
    dispatch_semaphore_signal(done);
  }];
  if (dispatch_semaphore_wait(
          done, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) != 0) {
    LogToOS(NS_T("Timed out waiting for a leftover helper"));
  }
  [connection invalidate];
  [connection release];
  dispatch_release(done);
}

bool IsOwnedByGroupAdmin(const char* aAppBundle) {
  MacAutoreleasePool pool;

  NSString* appDir = [NSString stringWithUTF8String:aAppBundle];
  NSFileManager* fileManager = [NSFileManager defaultManager];

  NSDictionary* attributes = [fileManager attributesOfItemAtPath:appDir
                                                           error:nil];
  bool isOwnedByAdmin = false;
  if (attributes &&
      [[attributes valueForKey:NSFileGroupOwnerAccountID] intValue] == 80) {
    isOwnedByAdmin = true;
  }
  return isOwnedByAdmin;
}

void SetGroupOwnershipAndPermissions(const char* aAppBundle) {
  MacAutoreleasePool pool;

  NSString* appDir = [NSString stringWithUTF8String:aAppBundle];
  NSFileManager* fileManager = [NSFileManager defaultManager];

  NSError* error = nil;
  NSArray* paths = [fileManager subpathsOfDirectoryAtPath:appDir error:&error];
  if (error) {
    return;
  }

  // Set group ownership of Firefox.app to 80 ("admin") and permissions to
  // 0775.
  if (![fileManager setAttributes:@{
        NSFileGroupOwnerAccountID : @(80),
        NSFilePosixPermissions : @(0775)
      }
                     ofItemAtPath:appDir
                            error:&error] ||
      error) {
    return;
  }

  NSArray* permKeys = [NSArray
      arrayWithObjects:NSFileGroupOwnerAccountID, NSFilePosixPermissions, nil];
  // For all descendants of Firefox.app, set group ownership to 80 ("admin") and
  // ensure write permission for the group.
  for (NSString* currPath in paths) {
    NSString* child = [appDir stringByAppendingPathComponent:currPath];
    NSDictionary* oldAttributes = [fileManager attributesOfItemAtPath:child
                                                                error:&error];
    if (error) {
      return;
    }
    // Skip symlinks, since they could be pointing to files outside of the .app
    // bundle.
    if ([oldAttributes fileType] == NSFileTypeSymbolicLink) {
      continue;
    }
    NSNumber* oldPerms =
        (NSNumber*)[oldAttributes valueForKey:NSFilePosixPermissions];
    NSArray* permObjects = [NSArray
        arrayWithObjects:[NSNumber numberWithUnsignedLong:80],
                         [NSNumber
                             numberWithUnsignedLong:[oldPerms shortValue] |
                                                    020],
                         nil];
    NSDictionary* attributes = [NSDictionary dictionaryWithObjects:permObjects
                                                           forKeys:permKeys];
    if (![fileManager setAttributes:attributes
                       ofItemAtPath:child
                              error:&error] ||
        error) {
      return;
    }
  }
}
