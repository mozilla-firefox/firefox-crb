#!/usr/bin/env python3

# Minify all json files from the resource directory

import glob
import json

for json_path in glob.glob("components/remote_settings/dumps/main/*.json"):
    with open(json_path, encoding="utf-8") as json_fd:
        json_dict = json.load(json_fd)

    with open(json_path, mode="w", encoding="utf-8") as json_fd:
        json.dump(json_dict, json_fd, indent=None, separators=(',', ':'))
