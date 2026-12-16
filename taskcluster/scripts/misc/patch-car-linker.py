# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import argparse
import shutil
import tempfile
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("driver", type=Path)
parser.add_argument("compressor", type=Path)
parser.add_argument("phase_log", type=Path)
parser.add_argument("--during-link", type=Path)
args = parser.parse_args()
source = args.driver.read_text()
link_marker = "            # Run the linker by invoking the compiler driver.\n"
if source.count(link_marker) != 1:
    raise SystemExit("Chromium linker invocation changed")
uncached_framework = """            if (
                self._object_path_lto is not None
                and os.path.basename(self._get_linker_output()) == 'Chromium Framework'
            ):
                self._compiler_driver_args = [
                    arg
                    for arg in self._compiler_driver_args
                    if not arg.startswith((
                        '-Wl,-cache_path_lto,',
                        '-Wl,--thinlto-cache-policy=',
                    ))
                ]
                self._sample_framework_disk('framework-link-start')

"""
source = source.replace(link_marker, uncached_framework + link_marker)
if args.during_link is not None:
    invocation = """            subprocess.check_call(
                [self._driver_path] + self._compiler_driver_args, env=env
            )
"""
    if source.count(invocation) != 1:
        raise SystemExit("Chromium linker invocation changed")
    batch_log = args.phase_log.with_name("native-link-compression.jsonl")
    source = source.replace(
        invocation,
        f"""            command = [self._driver_path] + self._compiler_driver_args
            if (
                self._object_path_lto is not None
                and os.path.basename(self._get_linker_output()) == 'Chromium Framework'
            ):
                command = [
                    sys.executable,
                    {str(args.during_link)!r},
                    self._object_path_lto.name,
                    {str(args.compressor)!r},
                    {str(batch_log)!r},
                    *command,
                ]
            subprocess.check_call(command, env=env)
""",
    )
start = source.index("    def run_dsymutil(")
end = source.index("    def set_dsymutil_path(", start)
method = source[start:end]
setup_marker = "        tools_paths = _find_tools_paths(self._args)\n"
done_marker = "\n        return [dsym_out]\n"
if method.count(setup_marker) != 1 or method.count(done_marker) != 1:
    raise SystemExit("Chromium linker driver shape changed")

setup = f"""
        compact_lto = self._object_path_lto is not None and base == 'Chromium Framework'
        if compact_lto:
            self._sample_framework_disk('link-complete')
            subprocess.check_call([
                {str(args.compressor)!r}, 'compress', '--verify', '--',
                self._object_path_lto.name,
            ])
            self._sample_framework_disk('native-objects-compressed')

"""
cleanup = """
        if compact_lto:
            self._sample_framework_disk('dsym-complete')
            self._object_path_lto.cleanup()
            self._sample_framework_disk('native-objects-reclaimed')
"""
sample = rf"""    def _sample_framework_disk(self, phase):
        from datetime import datetime, timezone

        object_path = self._object_path_lto.name
        object_kib = 0
        if os.path.isdir(object_path):
            counts = subprocess.check_output(['/usr/bin/du', '-sk', object_path])
            object_kib = int(counts.split()[0])
        with open({str(args.phase_log)!r}, 'a') as log:
            stamp = datetime.now(timezone.utc).isoformat()
            free_kib = shutil.disk_usage(os.getcwd()).free // 1024
            log.write(f'{{stamp}}\t{{phase}}\t{{object_kib}}\t{{free_kib}}\n')

"""
method = method.replace(setup_marker, setup + setup_marker)
method = method.replace(done_marker, cleanup + done_marker)
with tempfile.NamedTemporaryFile(
    mode="w", dir=args.driver.parent, prefix=".car-linker-driver-", delete=False
) as handle:
    handle.write(source[:start] + method + sample + source[end:])
    patched = Path(handle.name)
shutil.copymode(args.driver, patched)
patched.replace(args.driver)
