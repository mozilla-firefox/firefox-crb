/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef UpdaterHelperProtocol_h
#define UpdaterHelperProtocol_h

#import <Foundation/Foundation.h>

// Returns the bundle identifier of the privileged helper tool, from the
// embedded Info.plist's CFBundleIdentifier. It is also the helper's launchd
// label and mach service name. SMJobBless requires the label to be the helper's
// file name and its SMPrivilegedExecutables key.
// Each Firefox edition (Release, Developer Edition, Nightly, ...) builds
// its own helper id so independent helpers can coexist on disk.
NSString* GetUpdaterHelperBundleID(void);

// The result that the helper sends in its applyUpdate reply.
typedef NS_ENUM(NSInteger, UpdaterHelperApplyResult) {
  // The helper ran the update, which succeeded and recorded its result in the
  // status file.
  UpdaterHelperApplyResultSucceeded = 0,
  // The helper refused the request, or ran an update that failed, and recorded
  // an error in the status file.
  UpdaterHelperApplyResultFailed = 1,
  // The helper didn't record anything in the status file.
  UpdaterHelperApplyResultNotRecorded = 2,
  // The helper was already handling another request and didn't take this one.
  UpdaterHelperApplyResultBusy = 3,
  // The helper was already handling a request from the same user for the same
  // update directory, and didn't take this one.
  UpdaterHelperApplyResultBusyWithSameUpdate = 4,
};

// XPC interface exposed by the privileged helper tool to the unelevated
// updater. Both peers are the signed updater binary. The helper only accepts a
// client that satisfies the updater's code-signing requirement. On macOS 13
// and later the client checks the helper against the same requirement. Before
// that it relies on launchd, which only lets a daemon loaded into the system
// domain register the helper's mach service name.
@protocol UpdaterHelperProtocol

// Apply a pending update with the supplied updater arguments. The helper takes
// the first request that it receives, and replies to any later applyUpdate
// with UpdaterHelperApplyResultBusy right away. After the request that it
// took, it waits up to 10 seconds for the client to disconnect and exits. It
// stays installed for later updates.
- (void)applyUpdate:(NSArray<NSString*>*)aArguments
              reply:(void (^)(UpdaterHelperApplyResult aResult))aReply;

// Asks a helper that is still installed from an earlier update to remove
// itself, without applying an update. The helper removes itself once the
// client has disconnected.
- (void)removeHelperWithReply:(void (^)(void))aReply;

// Returns the helper binary's MOZ_BUILDID, used by the unelevated client
// to decide whether the on-disk helper is current relative to the staged
// updater. The build id varies on every build, so any actual code change
// to the updater triggers a self-update before applyUpdate runs.
- (void)getBuildIDWithReply:(void (^)(NSString* aBuildID))aReply;

// Replaces the on-disk binary at /Library/PrivilegedHelperTools/<id> with
// the contents of aNewBinaryPath. The helper validates the staged copy
// against its own SMPrivilegedExecutables requirement before installing
// it; on validation failure the existing helper stays in place untouched.
// aErrorMessage is non-nil on failure with a human-readable description.
// On success the helper keeps running until the client confirms receipt of
// the reply with selfUpdateReplyReceived.
// A helper that is handling another request refuses.
- (void)selfUpdateWithBinaryPath:(NSString*)aNewBinaryPath
                           reply:(void (^)(BOOL aSuccess,
                                           NSString* aErrorMessage))aReply;

// Sent by the client once it has received a successful selfUpdate reply.
// The helper exits on receipt so that launchd respawns the daemon from the
// new binary on the next inbound message. Ignored unless a selfUpdate has
// replaced the binary.
- (void)selfUpdateReplyReceived;

@end

#endif  // UpdaterHelperProtocol_h
