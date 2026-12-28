#!/bin/sh
set -eu
install -d -m 0700 -o redis -g redis /run/orla-redis/tls
for entry in internal_ca redis_cert redis_key redis_acl; do
  install -m 0600 -o redis -g redis "/run/secrets/$entry" "/run/orla-redis/tls/$entry"
done
exec /usr/local/bin/docker-entrypoint.sh redis-server /orla/redis.conf
