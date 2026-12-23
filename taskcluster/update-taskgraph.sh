#!/bin/bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

# Move the tree to a new taskgraph release: pin it in
# taskcluster/requirements.in, regenerate taskcluster/requirements.txt, and
# point the git decision task in .taskcluster.yml at the matching
# mozillareleases/taskgraph decision image, by tag and digest. The two must
# stay in step: the image carries the run-task the decision task clones with.
#
# Usage: taskcluster/update-taskgraph.sh <version>

set -euo pipefail

if [ $# -ne 1 ]; then
    echo "usage: $0 <taskgraph version>" >&2
    exit 1
fi
version="$1"
topsrcdir="$(cd "$(dirname "$0")/.." && pwd)"
image="mozillareleases/taskgraph"
tag="decision-v${version}"

cd "${topsrcdir}/taskcluster"
sed -i.bak -E "s/^(taskcluster-taskgraph(\[[^]]*\])?==).*/\1${version}/" requirements.in
rm requirements.in.bak
uv pip compile requirements.in --generate-hashes -o requirements.txt --universal --python-version 3.10

# The registry answers a manifest HEAD with the digest the image is pinned by.
token="$(curl -fsS "https://auth.docker.io/token?service=registry.docker.io&scope=repository:${image}:pull" \
    | python3 -c 'import json, sys; print(json.load(sys.stdin)["token"])')"
digest="$(curl -fsSI -H "Authorization: Bearer ${token}" \
    -H "Accept: application/vnd.oci.image.manifest.v1+json, application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.v2+json, application/vnd.docker.distribution.manifest.list.v2+json" \
    "https://registry-1.docker.io/v2/${image}/manifests/${tag}" \
    | tr -d '\r' | awk 'tolower($1) == "docker-content-digest:" { print $2 }')"
if [ -z "${digest}" ]; then
    echo "no digest for ${image}:${tag}; is the release published?" >&2
    exit 1
fi

cd "${topsrcdir}"
sed -i.bak -E "s|'${image}:decision-v[^@']*@sha256:[0-9a-f]*'|'${image}:${tag}@${digest}'|" .taskcluster.yml
rm .taskcluster.yml.bak
grep -q "${image}:${tag}@${digest}" .taskcluster.yml || {
    echo "the git decision task's image line was not found in .taskcluster.yml" >&2
    exit 1
}
echo "taskgraph ${version}: requirements updated, git decision task on ${image}:${tag}@${digest}"
