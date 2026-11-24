#!/usr/bin/env bash
# Lays each captured screen (test-results/screens/<name>.png) beside the picture of the same name in another folder,
# reference on the left, into test-results/compare/<name>.png. A name is the whole file name (<nn>-<screen>-<theme>.png):
# the number alone is not one screen's (the notes panel's three states share 71), so only an identical name is a match.
# Usage: npm run screens:compare -- <folder with the other pictures>   (needs ImageMagick's `magick`)
set -euo pipefail
other="${1:?usage: compare-screens.sh <folder of pictures named as test-results/screens/ names them>}"
here="$(cd "$(dirname "$0")/.." && pwd)"
out="$here/test-results/compare"
mkdir -p "$out"
count=0
for mine in "$here"/test-results/screens/*-graphite.png "$here"/test-results/screens/*-paper.png; do
  [ -e "$mine" ] || continue
  name="$(basename "$mine")"
  ref="$other/$name"
  [ -e "$ref" ] || { echo "no picture named $name"; continue; }
  magick montage "$ref" "$mine" -tile 2x1 -geometry 1000x625+4+4 -background '#808080' "$out/$name"
  count=$((count + 1))
done
echo "$count montages in $out"
