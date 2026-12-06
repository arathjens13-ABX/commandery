#!/usr/bin/env bash
# Fetch the Forge card data Commandery builds its database from (GPL-3.0, https://github.com/Card-Forge/forge).
# Sparse checkout: only card scripts, editions, formats, lists, tokens and Commander precons (~200 MB).
#
# Environment:
#   FORGE_REF  commit SHA, tag or branch to use (default: the pinned commit below; use FORGE_REF=master for the latest data).
#   FORGE_DIR  checkout directory (default: <repo>/vendor/forge).
#   FORGE_SRC  a local Forge checkout (directory containing forge-gui/res): copy the needed paths from it instead of cloning (offline builds, tests).
set -euo pipefail
cd "$(dirname "$0")/.."
DEFAULT_REF="0fe10df9469adae50a6645b81e14847445aaefaf"
REF="${FORGE_REF:-$DEFAULT_REF}"
DEST="${FORGE_DIR:-vendor/forge}"
URL="https://github.com/Card-Forge/forge.git"
PATHS=(forge-gui/res/cardsfolder forge-gui/res/editions forge-gui/res/formats forge-gui/res/lists forge-gui/res/tokenscripts
  "forge-gui/res/adventure/Realm of Legends/decks/starter/commanderprecon")

if [ -n "${FORGE_SRC:-}" ]; then
  for p in "${PATHS[@]}"; do
    mkdir -p "$DEST/$(dirname "$p")"
    rm -rf "${DEST:?}/$p"
    cp -a "$FORGE_SRC/$p" "$DEST/$p"
  done
  echo "Forge data copied from $FORGE_SRC to $DEST (no git metadata; ref not verified)"
  exit 0
fi

if [ ! -d "$DEST/.git" ]; then
  mkdir -p "$DEST"
  git -C "$DEST" init -q
  git -C "$DEST" remote add origin "$URL"
fi
git -C "$DEST" remote set-url origin "$URL"
git -C "$DEST" config extensions.partialClone origin 2>/dev/null || true
git -C "$DEST" sparse-checkout set --skip-checks "${PATHS[@]}"
if [ "$(git -C "$DEST" rev-parse HEAD 2>/dev/null || true)" != "$REF" ]; then
  # works for a full SHA, a tag or a branch; --depth 1 keeps it small
  git -C "$DEST" fetch --depth 1 --filter=blob:none origin "$REF"
  git -C "$DEST" checkout -q --force FETCH_HEAD
fi
echo "Forge data ready at $DEST ($(git -C "$DEST" rev-parse --short HEAD), ref $REF)"
