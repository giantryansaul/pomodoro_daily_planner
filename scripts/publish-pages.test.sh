#!/usr/bin/env bash
# Exercises scripts/publish-pages.sh against a throwaway local repository. Run: bash scripts/publish-pages.test.sh
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/publish-pages.sh"
sandbox="$(mktemp -d)"
trap 'rm -rf "$sandbox"' EXIT

git init -q --bare "$sandbox/remote.git"
git init -q "$sandbox/checkout"
cd "$sandbox/checkout"
git remote add origin "$sandbox/remote.git"

failures=0
check() { # check <description> <command...>
  local description="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "ok   $description"; else echo "FAIL $description"; failures=$((failures + 1)); fi
}
published() { git --git-dir="$sandbox/remote.git" show "gh-pages:$1"; }
has() { published "$1" >/dev/null 2>&1; }
lacks() { ! has "$1"; }
commit_count() { git --git-dir="$sandbox/remote.git" rev-list --count gh-pages; }
one_commit() { [ "$(commit_count)" = "1" ]; }
content_is() { [ "$(published "$1")" = "$2" ]; }
site() { # site <dir> <file=content>...
  local dir="$sandbox/$1"; shift
  rm -rf "$dir"; mkdir -p "$dir"
  for pair in "$@"; do mkdir -p "$(dirname "$dir/${pair%%=*}")"; printf '%s' "${pair#*=}" > "$dir/${pair%%=*}"; done
}

# --- first publish creates the branch with the site's root files
site main-1 index.html=main-v1 e2e/index.html=report-v1 old.txt=stale
check "put succeeds when the branch does not exist yet" bash "$script" put "$sandbox/main-1" main
check "main/ is published" content_is main/index.html main-v1
check "nested files are published" content_is main/e2e/index.html report-v1
check "root index redirects to main/" bash -c "git --git-dir='$sandbox/remote.git' show gh-pages:index.html | grep -q 'url=main/'"
check ".nojekyll exists" has .nojekyll
check "vercel.json turns off Vercel builds for this branch" bash -c "git --git-dir='$sandbox/remote.git' show gh-pages:vercel.json | grep -q '\"deploymentEnabled\": *false'"
check "branch is a single commit" one_commit

# --- a second folder leaves the first alone
site pr-7 index.html=pr7-v1
check "put to pr/7 succeeds" bash "$script" put "$sandbox/pr-7" pr/7
check "pr/7 is published" content_is pr/7/index.html pr7-v1
check "main/ is still there" content_is main/index.html main-v1
check "branch is still a single commit" one_commit

# --- publishing again replaces the folder, dropping files that are gone
site main-2 index.html=main-v2
check "put to main again succeeds" bash "$script" put "$sandbox/main-2" main
check "main/ has the new content" content_is main/index.html main-v2
check "files missing from the new build are removed" lacks main/old.txt
check "pr/7 survives a main publish" content_is pr/7/index.html pr7-v1
check "branch is still a single commit after a replace" one_commit

# --- screenshots are seeded once and never overwritten by seeding
site shots-a pomday-light.png=shot-a
site shots-b pomday-light.png=shot-b
check "put with seed screenshots succeeds" env SEED_SCREENSHOTS_FROM="$sandbox/shots-a" bash "$script" put "$sandbox/pr-7" pr/7
check "screenshots/ is seeded when absent" content_is screenshots/pomday-light.png shot-a
check "a later seed succeeds" env SEED_SCREENSHOTS_FROM="$sandbox/shots-b" bash "$script" put "$sandbox/pr-7" pr/7
check "a later seed does not overwrite" content_is screenshots/pomday-light.png shot-a
check "an explicit put to screenshots does overwrite" bash -c "bash '$script' put '$sandbox/shots-b' screenshots && [ \"\$(git --git-dir='$sandbox/remote.git' show gh-pages:screenshots/pomday-light.png)\" = shot-b ]"

# --- remove
check "remove pr/7 succeeds" bash "$script" remove pr/7
check "pr/7 is gone" lacks pr/7/index.html
check "main/ survives a remove" content_is main/index.html main-v2
check "removing a folder that was never published succeeds" bash "$script" remove pr/99
check "branch is still a single commit after removes" one_commit

# --- two publishes at the same moment both land
site pr-8 index.html=pr8
site pr-9 index.html=pr9
bash "$script" put "$sandbox/pr-8" pr/8 >/dev/null 2>&1 & first=$!
bash "$script" put "$sandbox/pr-9" pr/9 >/dev/null 2>&1 & second=$!
race_ok=0; wait "$first" || race_ok=1; wait "$second" || race_ok=1
check "both racing publishes exit 0" [ "$race_ok" = "0" ]
check "racing publish pr/8 landed" content_is pr/8/index.html pr8
check "racing publish pr/9 landed" content_is pr/9/index.html pr9
check "branch is a single commit after the race" one_commit

# --- run from a subfolder of the checkout, everything already published survives
mkdir -p "$sandbox/checkout/sub/deeper"
site pr-10 index.html=pr10
check "put from a subfolder succeeds" bash -c "cd '$sandbox/checkout/sub/deeper' && bash '$script' put '$sandbox/pr-10' pr/10"
check "the new folder is published" content_is pr/10/index.html pr10
check "main/ survives a publish from a subfolder" content_is main/index.html main-v2
check "other folders survive a publish from a subfolder" content_is pr/8/index.html pr8
check "a relative source folder works from a subfolder" bash -c "mkdir -p '$sandbox/checkout/sub/out' && printf rel > '$sandbox/checkout/sub/out/index.html' && cd '$sandbox/checkout/sub' && bash '$script' put out pr/11 && [ \"\$(git --git-dir='$sandbox/remote.git' show gh-pages:pr/11/index.html)\" = rel ]"

# --- an unreachable remote is an error, not "nothing to remove"
check "remove fails when the remote cannot be reached" bash -c "! PUBLISH_PAGES_MAX_ATTEMPTS=1 PAGES_REMOTE='$sandbox/no-such-remote.git' bash '$script' remove pr/8"
check "put fails when the remote cannot be reached" bash -c "! PUBLISH_PAGES_MAX_ATTEMPTS=1 PAGES_REMOTE='$sandbox/no-such-remote.git' bash '$script' put '$sandbox/pr-8' pr/8"
check "a failed remove leaves the folder published" content_is pr/8/index.html pr8

# --- bad input is refused
check "refuses a destination outside the site" bash -c "! bash '$script' put '$sandbox/pr-8' ../escape"
check "refuses an absolute destination" bash -c "! bash '$script' put '$sandbox/pr-8' /etc"
check "refuses an empty destination" bash -c "! bash '$script' remove ''"
check "refuses a source folder that does not exist" bash -c "! bash '$script' put '$sandbox/no-such-dir' main"
check "refuses a destination with a trailing slash" bash -c "! bash '$script' put '$sandbox/pr-8' pr/"
check "a refused trailing-slash put changed nothing" content_is pr/9/index.html pr9
check "refuses a destination with an empty segment" bash -c "! bash '$script' put '$sandbox/pr-8' pr//8"
check "refuses an unknown command" bash -c "! bash '$script' frobnicate main"

# --- with no branch at all, remove is a no-op that creates nothing
git init -q --bare "$sandbox/empty.git"
check "remove succeeds when the branch does not exist" env PAGES_REMOTE="$sandbox/empty.git" bash "$script" remove pr/1
check "remove does not create the branch" bash -c "! git --git-dir='$sandbox/empty.git' rev-parse --verify -q gh-pages"

echo
if [ "$failures" -gt 0 ]; then echo "$failures check(s) failed"; exit 1; fi
echo "all checks passed"
