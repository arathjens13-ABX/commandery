#!/bin/sh
# Container entrypoint: make the data volume writable for the unprivileged "node" user, then drop root.
# Hosted volumes (Fly, Render, Docker named volumes) are often created root-owned.
# If the container is already started as a non-root user (docker run --user, Kubernetes runAsUser) it just execs.
set -e
DATA="$(dirname "${DB_PATH:-/data/commandery.db}")"
mkdir -p "$DATA" 2>/dev/null || true

# One-shot restore: RESTORE_FROM=/data/backups/commandery-YYYYMMDDTHHMMSSZ.db.gz (or a plain .db) replaces the live database at boot.
# The current database is kept as <DB>.pre-restore-<time>. A marker file stops it re-running on every restart,
# so you can (and should) unset RESTORE_FROM afterwards.
if [ -n "${RESTORE_FROM:-}" ]; then
  DB="${DB_PATH:-/data/commandery.db}"
  # a plain .db is compressed by the next backup run: accept its old name
  if [ ! -f "$RESTORE_FROM" ] && [ -f "$RESTORE_FROM.gz" ]; then RESTORE_FROM="$RESTORE_FROM.gz"; fi
  MARK="$DATA/.restored.$(basename "$RESTORE_FROM" .gz)"
  if [ -e "$MARK" ]; then
    echo "restore: $RESTORE_FROM already restored (marker $MARK); ignoring RESTORE_FROM, unset it" >&2
  elif [ ! -f "$RESTORE_FROM" ]; then
    echo "restore: $RESTORE_FROM not found; refusing to start" >&2
    exit 1
  else
    # unpack first, so a damaged file or a full disk leaves the current database alone
    case "$RESTORE_FROM" in
      *.gz) gzip -dc "$RESTORE_FROM" > "$DB.restoring" ;;
      *) cp "$RESTORE_FROM" "$DB.restoring" ;;
    esac
    if [ -f "$DB" ]; then mv "$DB" "$DB.pre-restore-$(date -u +%Y%m%dT%H%M%SZ)"; fi
    rm -f "$DB-wal" "$DB-shm"
    mv "$DB.restoring" "$DB"
    : > "$MARK"
    echo "restore: database replaced from $RESTORE_FROM" >&2
  fi
fi

if [ "$(id -u)" = "0" ]; then
  chown -R node:node "$DATA" 2>/dev/null || echo "warning: could not chown $DATA" >&2
  exec setpriv --reuid=node --regid=node --init-groups -- "$@"
fi
exec "$@"
