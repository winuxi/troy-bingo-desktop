#!/usr/bin/env bash
set -euo pipefail

SRC_SOUNDS="../troy-games/public/assets/templates/basic/sounds"
DEST_SOUNDS="./public/sounds"

if [ ! -d "$SRC_SOUNDS" ]; then
  echo "Source sounds folder not found at $SRC_SOUNDS"
  exit 1
fi

mkdir -p "$DEST_SOUNDS"
rsync -av --delete "$SRC_SOUNDS/" "$DEST_SOUNDS/"
echo "Synced Shop Bingo audio packs to $DEST_SOUNDS"
