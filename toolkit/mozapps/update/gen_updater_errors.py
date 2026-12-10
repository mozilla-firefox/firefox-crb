# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

# Keeps UpdaterErrors.sys.mjs and the labels of update.status_error_code in
# metrics.yaml in sync with common/updatererrors.h. The build runs main(), which
# fails if they are out of date. Running this script directly regenerates
# UpdaterErrors.sys.mjs.

import os
import re

DEFINE_RE = re.compile(r"^#define\s+(\w+)\s+(\d+)$")
REGENERATE_COMMAND = "./mach python toolkit/mozapps/update/gen_updater_errors.py"


def parse_header(path):
    codes = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line.startswith("#define") or line == "#define UPDATEERRORS_H":
                continue
            match = DEFINE_RE.match(line)
            if not match:
                raise ValueError(f"{path}: unexpected definition: {line}")
            name, code = match.group(1), int(match.group(2))
            if code in codes.values():
                raise ValueError(f"{path}: {name} reuses error code {code}")
            codes[name] = code
    return codes


def status_codes(codes):
    return {name: code for name, code in codes.items() if code != 0}


def generate_module(codes):
    lines = [
        "/* This Source Code Form is subject to the terms of the Mozilla Public",
        " * License, v. 2.0. If a copy of the MPL was not distributed with this",
        " * file, You can obtain one at http://mozilla.org/MPL/2.0/. */",
        "",
        "// Generated from common/updatererrors.h. Do not edit, run",
        f"// `{REGENERATE_COMMAND}` instead.",
        "",
    ]
    lines += [f"export const {name} = {code};" for name, code in codes.items()]
    lines += ["", "export const STATUS_ERROR_CODE_NAMES = new Map(["]
    lines += [f'  [{code}, "{name}"],' for name, code in status_codes(codes).items()]
    lines += ["]);", ""]
    return "\n".join(lines)


def check_metric_labels(metrics_path, names):
    import yaml

    with open(metrics_path, encoding="utf-8") as f:
        metric = yaml.safe_load(f)["update"]["status_error_code"]
    labels = metric["dual_labels"]["category"]["labels"]
    missing = sorted(set(names) - set(labels))
    unknown = sorted(set(labels) - set(names))
    if missing or unknown:
        raise ValueError(
            f"The category labels of update.status_error_code in {metrics_path} "
            f"must match the error codes of updatererrors.h. "
            f"Missing labels: {missing}. Labels that aren't error codes: {unknown}."
        )


def main(output, header_path, metrics_path, module_path):
    codes = parse_header(header_path)
    check_metric_labels(metrics_path, status_codes(codes))
    with open(module_path, encoding="utf-8") as f:
        if f.read() != generate_module(codes):
            raise ValueError(
                f"{module_path} is out of date with {header_path}. "
                f"Run `{REGENERATE_COMMAND}` to regenerate it."
            )
    output.write("ok\n")


if __name__ == "__main__":
    here = os.path.dirname(os.path.abspath(__file__))
    module = generate_module(
        parse_header(os.path.join(here, "common", "updatererrors.h"))
    )
    with open(
        os.path.join(here, "UpdaterErrors.sys.mjs"), "w", encoding="utf-8", newline="\n"
    ) as f:
        f.write(module)
