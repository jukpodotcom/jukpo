#!/usr/bin/env bash
# Lays each captured screen (test-results/screens/<nn>-*-<theme>.png) beside another folder's picture of the
# same number and theme (<nn>-*-<theme>.png), reference on the left, into test-results/compare/<nn>-<theme>.png.
# Usage: npm run screens:compare -- <folder with the other pictures>   (needs ImageMagick's `magick`)
set -euo pipefail
other="${1:?usage: compare-screens.sh <folder of pictures named <nn>-*-<graphite|paper>.png>}"
here="$(cd "$(dirname "$0")/.." && pwd)"
out="$here/test-results/compare"
mkdir -p "$out"
count=0
for mine in "$here"/test-results/screens/*-graphite.png "$here"/test-results/screens/*-paper.png; do
  [ -e "$mine" ] || continue
  name="$(basename "$mine" .png)"
  # The idea page's own pictures are named idea-<nn>-…, so their numbers do not meet those of other screens.
  prefix=""
  [ "${name#idea-}" != "$name" ] && prefix="idea-"
  number="${name#idea-}"
  number="${number%%-*}"
  theme="${name##*-}"
  ref="$(ls "$other"/"$number"-*-"$theme".png 2>/dev/null | head -1 || true)"
  [ -n "$ref" ] || { echo "no picture for $number ($theme)"; continue; }
  magick montage "$ref" "$mine" -tile 2x1 -geometry 1000x625+4+4 -background '#808080' "$out/${prefix}$number-$theme.png"
  count=$((count + 1))
done
echo "$count montages in $out"
