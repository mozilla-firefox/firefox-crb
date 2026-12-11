/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef minidump_MinidumpHandler_h
#define minidump_MinidumpHandler_h

namespace js::minidump {

// Call first thing in main(). If the process was started as a minidump
// dumper, writes the minidump and exits. Otherwise, if $JS_MINIDUMP_DIR is
// set, installs signal handlers that write a minidump into that directory when
// the process crashes, unless js::NoteIntentionalCrash() was called first.
// Must run before JS_Init so that the engine's signal handlers chain to these.
void Init(int argc, char** argv);

}  // namespace js::minidump

#endif  // minidump_MinidumpHandler_h
