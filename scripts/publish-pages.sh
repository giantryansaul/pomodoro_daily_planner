#!/usr/bin/env bash
# Publishes a folder to (or removes one from) the branch GitHub Pages serves.
#
#   scripts/publish-pages.sh put <source-dir> <dest-subdir>   replace <dest-subdir> with the contents of <source-dir>
#   scripts/publish-pages.sh remove <dest-subdir>             delete it; fine if it, or the whole branch, is not there
#
# Environment:
#   PAGES_REMOTE           git remote name or URL to publish to (default: origin)
#   PAGES_BRANCH           branch Pages serves (default: gh-pages)
#   SEED_SCREENSHOTS_FROM  with put: a folder copied to /screenshots/ only if the site has no /screenshots/ yet
#   PUBLISH_PAGES_MAX_ATTEMPTS  how many times to try before giving up (default: 6)
#
# Must be run inside a git checkout (any folder of it), whose credentials it uses. The checkout itself is not touched.
#
# The branch never keeps history: every publish rewrites it as ONE commit, so old reports do not pile up
# in the repository. Two publishes can finish at the same moment (two pull requests, or a pull request
# and main), so the push only succeeds if the branch is still where it was fetched; otherwise the work is
# redone on top of whatever the other publish left.
set -euo pipefail

usage() {
  sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

command="${1:-}"
case "$command" in
  put)
    [ $# -eq 3 ] || usage
    source_dir="$2"
    dest="$3"
    [ -d "$source_dir" ] || { echo "publish-pages: source folder not found: $source_dir" >&2; exit 2; }
    source_dir="$(cd "$source_dir" && pwd)"
    ;;
  remove)
    [ $# -eq 2 ] || usage
    dest="$2"
    ;;
  *) usage ;;
esac

# The destination must be a plain relative path inside the site.
case "$dest" in
  "" | /* | */ | *//* | . | .. | ../* | */.. | */../* | ./* | */. | */./* | .git | .git/*)
    echo "publish-pages: refusing destination '$dest'" >&2
    exit 2
    ;;
esac

remote="${PAGES_REMOTE:-origin}"
branch="${PAGES_BRANCH:-gh-pages}"
seed_screenshots="${SEED_SCREENSHOTS_FROM:-}"
if [ -n "$seed_screenshots" ]; then
  [ -d "$seed_screenshots" ] && seed_screenshots="$(cd "$seed_screenshots" && pwd)" || seed_screenshots=""
fi

git rev-parse --git-dir >/dev/null 2>&1 || { echo "publish-pages: run this inside a git checkout" >&2; exit 2; }
# `git archive` only packs the folder it is run from, so from a subfolder it would silently publish a site
# with everything else missing. Always work from the top of the checkout (the paths above are absolute by now).
cd "$(git rev-parse --show-toplevel)"

export GIT_AUTHOR_NAME="${GIT_AUTHOR_NAME:-github-actions[bot]}"
export GIT_AUTHOR_EMAIL="${GIT_AUTHOR_EMAIL:-41898282+github-actions[bot]@users.noreply.github.com}"
export GIT_COMMITTER_NAME="${GIT_COMMITTER_NAME:-$GIT_AUTHOR_NAME}"
export GIT_COMMITTER_EMAIL="${GIT_COMMITTER_EMAIL:-$GIT_AUTHOR_EMAIL}"

workdir="$(mktemp -d)"
trap 'rm -rf "$workdir"' EXIT

write_root_files() { # write_root_files <site-dir>
  cat > "$1/index.html" <<'HTML'
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="refresh" content="0; url=main/">
  <title>Pom Day test report</title>
</head>
<body>
  <p><a href="main/">Pom Day test report for the main branch</a></p>
</body>
</html>
HTML
  # GitHub Pages: serve files as they are (no Jekyll processing).
  : > "$1/.nojekyll"
  # Vercel builds every pushed branch of this repository; this one holds only generated files.
  printf '{\n  "git": { "deploymentEnabled": false }\n}\n' > "$1/vercel.json"
}

# Runs as an `if` condition, where `set -e` does not apply: every step that matters says `|| return 1` itself.
attempt() {
  local tree="$workdir/site" old="" new_tree new_commit
  rm -rf "$tree" "$workdir/index" || return 1
  mkdir -p "$tree" || return 1

  # Where is the branch now? ls-remote exits 2 when the remote answers but has no such branch;
  # anything else that is not success (network, permissions) is a real failure, never "no branch".
  local listed=0
  git ls-remote --exit-code --heads "$remote" "refs/heads/$branch" >/dev/null 2>"$workdir/ls-remote.err" || listed=$?
  if [ "$listed" -eq 0 ]; then
    git fetch --quiet --no-tags --depth=1 "$remote" "refs/heads/$branch" || return 1
    old="$(git rev-parse FETCH_HEAD)" || return 1
    git archive "$old" | tar -x -C "$tree" || return 1
  elif [ "$listed" -ne 2 ]; then
    cat "$workdir/ls-remote.err" >&2
    return 1
  fi

  if [ "$command" = "remove" ]; then
    # Nothing to do if the branch or the folder is not there: never create a commit for a no-op.
    if [ -z "$old" ] || [ ! -e "$tree/$dest" ]; then return 0; fi
    rm -rf "${tree:?}/$dest" || return 1
  else
    rm -rf "${tree:?}/$dest" || return 1
    mkdir -p "$tree/$dest" || return 1
    cp -R "$source_dir/." "$tree/$dest/" || return 1
    if [ -n "$seed_screenshots" ] && [ ! -e "$tree/screenshots" ]; then
      mkdir -p "$tree/screenshots" || return 1
      cp -R "$seed_screenshots/." "$tree/screenshots/" || return 1
    fi
  fi
  write_root_files "$tree" || return 1

  # Build one parentless commit from the folder, without touching the checkout's own index or files.
  GIT_INDEX_FILE="$workdir/index" git --work-tree="$tree" add --all --force . || return 1
  new_tree="$(GIT_INDEX_FILE="$workdir/index" git write-tree)" || return 1
  new_commit="$(git commit-tree "$new_tree" -m "Publish $command $dest")" || return 1

  # Only replace the branch if nobody else has moved it since the fetch (an empty value means "must not exist yet").
  git push --quiet "$remote" "$new_commit:refs/heads/$branch" "--force-with-lease=refs/heads/$branch:$old" || return 1
}

max_attempts="${PUBLISH_PAGES_MAX_ATTEMPTS:-6}"
for try in $(seq 1 "$max_attempts"); do
  if attempt; then
    echo "publish-pages: $command $dest done"
    exit 0
  fi
  echo "publish-pages: attempt $try of $max_attempts did not land (the branch may have moved); retrying" >&2
  sleep "$((RANDOM % 4 + 1))"
done

echo "publish-pages: gave up after $max_attempts attempts" >&2
exit 1
