#!/bin/sh
set -eu
umask 077
archive=${1:-"smart-building-$(date +%Y%m%d-%H%M%S).dump"}
temporary=$(mktemp "${archive}.XXXXXX")
trap 'rm -f "$temporary"' EXIT
docker compose exec -T db sh -c 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$temporary"
mv "$temporary" "$archive"
printf 'Saved %s\n' "$archive"
