#!/bin/sh
# Entra como root so para copiar os segredos e preparar a pasta. O backup roda como postgres (UID 70).
set -eu
install -d -m 0700 -o postgres -g postgres /run/orla-backup
for entry in pg_backup backup_recipient internal_ca; do
  install -m 0400 -o postgres -g postgres "/run/secrets/$entry" "/run/orla-backup/$entry"
done
chown postgres:postgres "$ORLA_BACKUP_DIR"
export PGPASSWORD_FILE=/run/orla-backup/pg_backup
export PGSSLROOTCERT=/run/orla-backup/internal_ca
export ORLA_BACKUP_CERT=/run/orla-backup/backup_recipient
exec gosu postgres node /orla/backup.mjs "$@"
