#!/usr/bin/env bash
set -euo pipefail
MIGRATION_DATABASE_URL="${MIGRATION_DATABASE_URL:-${DATABASE_URL_UNPOOLED:-}}"
if [[ -z "$MIGRATION_DATABASE_URL" ]]; then
  echo "MIGRATION_DATABASE_URL or DATABASE_URL_UNPOOLED is required for migrations" >&2
  exit 1
fi
export DATABASE_URL="$MIGRATION_DATABASE_URL"
cd "$(dirname "$0")/wizdesk_backend"
python manage.py check_production_config
python manage.py migrate --noinput
python manage.py flushexpiredtokens
