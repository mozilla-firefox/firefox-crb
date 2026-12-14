#!/bin/bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
#
# Copies the git commit behind Pine's tip to mozilla-releng/git-backing, so
# Pine tasks can check it out. Same deploy key and push as `mach try`.
#
# Usage: pine-git-backing-push.sh [--yes] [git-sha] [git-checkout]
#   git-sha       defaults to the git_commit recorded in Pine's tip changeset
#   git-checkout  a git clone of Firefox that has the commit (default: the
#                 directory this is run from)
#
# Opens a browser tab for a one-hour Taskcluster sign-in. Nothing secret is
# printed. The key lives in a private temp dir that is deleted on exit.

set -euo pipefail

PINE=https://hg.mozilla.org/projects/pine
BACKING_SSH=git@github.com:mozilla-releng/git-backing.git
BACKING_HTTPS=https://github.com/mozilla-releng/git-backing
SECRET=project/releng/releng-github-git-backing-ssh
export TASKCLUSTER_ROOT_URL=https://firefox-ci-tc.services.mozilla.com

needs_confirmation=true
if [[ ${1:-} == --yes ]]; then
  needs_confirmation=false
  shift
fi
sha=${1:-}
checkout=${2:-$PWD}

if [[ -z $sha ]]; then
  sha=$(curl -sfL "$PINE/json-rev/tip" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("git_commit") or "")') || {
    echo "Couldn't read Pine's tip" >&2
    exit 1
  }
fi
if [[ -z $sha ]]; then
  echo "Pine's tip doesn't record a git commit. Its tasks check out from hg, nothing to do."
  exit 0
fi
echo "Commit: $sha"

if ! git -C "$checkout" cat-file -e "$sha^{commit}" 2>/dev/null; then
  echo "Fetching $sha into $checkout..."
  git -C "$checkout" fetch -q https://github.com/mozilla-firefox/firefox "$sha"
fi

if git ls-remote "$BACKING_HTTPS" "refs/heads/pine/$sha" | grep -q "$sha"; then
  echo "Already on git-backing as refs/heads/pine/$sha"
  exit 0
fi

echo "Push $sha to $BACKING_HTTPS at refs/heads/pine/$sha"
if [[ $needs_confirmation == true ]]; then
  answer=""
  if ! read -r -p "Continue? [y/N] " answer; then
    exit 0
  fi
  if [[ ! $answer =~ ^([yY]|[yY][eE][sS])$ ]]; then
    exit 0
  fi
fi

tmp=$(mktemp -d)
chmod 700 "$tmp"
trap 'rm -rf "$tmp"' EXIT

echo "Signing in to Taskcluster (approve the browser tab)..."
taskcluster signin --name pine-git-backing --expires 1h --scope "secrets:get:$SECRET" > "$tmp/creds.env"
set -a; source "$tmp/creds.env"; set +a

taskcluster api secrets get "$SECRET" |
  python3 -c 'import json,sys; print(json.load(sys.stdin)["secret"]["ssh_privkey"])' > "$tmp/key"
chmod 600 "$tmp/key"

echo "Pushing to git-backing..."
GIT_SSH_COMMAND="ssh -F /dev/null -i $tmp/key -o IdentitiesOnly=yes -o IdentityAgent=none -o StrictHostKeyChecking=accept-new" \
  git -C "$checkout" push "$BACKING_SSH" "${sha}:refs/heads/pine/${sha}"

git ls-remote "$BACKING_HTTPS" "refs/heads/pine/$sha"
echo "Done. Rerun the failed Pine tasks, or trigger the nightly."
