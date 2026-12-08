#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
    printf 'Usage: %s <backup-file.dump>\n' "$0" >&2
    exit 1
fi

archive=$1
if [ ! -f "$archive" ]; then
    printf 'Backup file not found: %s\n' "$archive" >&2
    exit 1
fi

docker compose stop backend
docker compose exec -T db sh -c \
    'pg_restore --clean --if-exists --no-owner --no-privileges -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$archive"
docker compose start backend
printf 'Restored %s\n' "$archive"