# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

from pathlib import Path

for path in (Path("third_party/blink/web_tests"), Path("chrome/test/data")):
    assert path.is_dir() and not path.is_symlink()
    for file in path.rglob("*"):
        if (
            file.suffix in (".gn", ".gni")
            or file.name == "test_data_without_webui.json"
        ):
            continue
        if file.is_symlink() or file.is_file():
            file.unlink()
