# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Generate UpdaterBuildId.h, a header that defines MOZ_BUILDID for the
updater.

The build id lives in the top-objdir buildid.h, which is not on the
standalone updater's include path. Re-emit its contents into a header that
does live on the updater's include path so launchchild_osx.mm can read
MOZ_BUILDID for the privileged-helper self-update build-id comparison.
"""


def main(output, buildid_header):
    output.write("/* Generated. Do not edit. */\n")
    with open(buildid_header) as fh:
        output.write(fh.read())
