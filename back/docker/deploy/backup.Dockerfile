FROM postgres:17-alpine
RUN apk add --no-cache nodejs openssl
WORKDIR /orla
COPY docker/deploy/backup.mjs docker/deploy/backup-entrypoint.sh ./
ENTRYPOINT ["sh", "/orla/backup-entrypoint.sh"]
