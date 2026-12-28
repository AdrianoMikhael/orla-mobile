#!/bin/sh
set -eu
install -d -m 0700 -o postgres -g postgres /run/orla-pg/tls
install -m 0600 -o postgres -g postgres /run/secrets/pg_key /run/orla-pg/tls/server.key
install -m 0644 -o postgres -g postgres /run/secrets/pg_cert /run/orla-pg/tls/server.crt
install -d -m 0700 -o postgres -g postgres /run/orla-pg/roles
for role in migrate app backup; do
  install -m 0400 -o postgres -g postgres "/run/secrets/pg_$role" "/run/orla-pg/roles/$role"
done
exec docker-entrypoint.sh postgres \
  -c ssl=on -c ssl_cert_file=/run/orla-pg/tls/server.crt -c ssl_key_file=/run/orla-pg/tls/server.key \
  -c ssl_min_protocol_version=TLSv1.2 -c hba_file=/orla/pg_hba.conf -c password_encryption=scram-sha-256
