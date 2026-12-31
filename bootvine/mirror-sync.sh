#!/usr/bin/env bash
set -euo pipefail

upstream="https://codeberg.org/wvhulle/bootvine"
mirror="https://github.com/boxfish-jp/bootvine.git"
temp="$(mktemp -d)"
trap 'rm -rf "$temp"' EXIT

for attempt in 1 2 3 4 5; do
  rm -rf "$temp/bootvine"
  if git clone --quiet --branch main "$upstream" "$temp/bootvine"; then
    break
  fi
  if [ "$attempt" -eq 5 ]; then
    echo "failed to fetch $upstream" >&2
    exit 1
  fi
  sleep "$attempt"
done

git -C "$temp/bootvine" fetch --quiet "$mirror" main
git -C "$temp/bootvine" merge-base --is-ancestor FETCH_HEAD HEAD
git -C "$temp/bootvine" push "$mirror" HEAD:refs/heads/main
echo "upstream rev: $(git -C "$temp/bootvine" rev-parse HEAD)"
