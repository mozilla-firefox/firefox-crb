# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import pickle
import sys

import buildconfig
from run_glean_parser import parse


class SortedSet(set):
    def __reduce__(self):
        return set, (sorted(self),)


def main(out_fd, *args):
    interesting_yamls = buildconfig.substs.get("MOZ_GLEAN_INTERESTING_METRICS_FILES")
    objects, options = parse(args, interesting_yamls)
    for category in objects.values():
        for obj in category.values():
            for name, value in vars(obj).items():
                if type(value) is set:
                    setattr(obj, name, SortedSet(value))
    pickle.dump((objects, options), out_fd)


if __name__ == "__main__":
    with open(sys.argv[1], "wb") as out_fd:
        main(out_fd, *sys.argv[2:])
