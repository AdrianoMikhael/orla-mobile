#!/bin/sh
(
  set -eu
  export ORLA_PG_MIGRATE_PASSWORD="$(cat /run/orla-pg/roles/migrate)"
  export ORLA_PG_APP_PASSWORD="$(cat /run/orla-pg/roles/app)"
  export ORLA_PG_BACKUP_PASSWORD="$(cat /run/orla-pg/roles/backup)"
  for password in "$ORLA_PG_MIGRATE_PASSWORD" "$ORLA_PG_APP_PASSWORD" "$ORLA_PG_BACKUP_PASSWORD"; do
    case "$password" in *[!a-fA-F0-9]*|'') echo "Use senhas PostgreSQL em hexadecimal." >&2; exit 1;; esac
    [ "${#password}" -ge 32 ] || { echo "Senha PostgreSQL curta." >&2; exit 1; }
  done
  if [ "$ORLA_PG_MIGRATE_PASSWORD" = "$ORLA_PG_APP_PASSWORD" ] || \
     [ "$ORLA_PG_MIGRATE_PASSWORD" = "$ORLA_PG_BACKUP_PASSWORD" ] || \
     [ "$ORLA_PG_APP_PASSWORD" = "$ORLA_PG_BACKUP_PASSWORD" ]; then
    echo "Use senhas distintas para as funcoes do PostgreSQL." >&2
    exit 1
  fi
  psql -X --quiet -v ON_ERROR_STOP=1 -v db_name="$POSTGRES_DB" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --file /orla/postgres-roles.sql
)
