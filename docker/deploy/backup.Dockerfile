FROM postgres:17-alpine
RUN apk add --no-cache nodejs openssl
WORKDIR /orla
COPY docker/deploy/backup.mjs ./
ENTRYPOINT ["node", "/orla/backup.mjs"]
