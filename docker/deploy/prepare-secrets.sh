#!/bin/sh
set -eu
umask 077
directory=${1:?informe um diretorio novo}
environment=${2:?informe staging ou production}
case "$environment" in staging|production) ;; *) exit 2;; esac
mkdir -m 0700 -- "$directory"
cd -- "$directory"

for role in admin migrate app backup; do
  openssl rand -hex 32 >"pg-$role"
done
openssl rand -hex 32 >redis-password
hash="$(tr -d '\r\n' <redis-password | openssl dgst -sha256 | awk '{print $NF}')"
printf 'user default off\nuser orla on #%s ~orla:%s:* -@all +ping +get +set +del +incr +decr +pttl +pexpire +eval +evalsha +script|load\n' \
  "$hash" "$environment" >redis.acl

openssl req -x509 -newkey rsa:3072 -nodes -days 1095 -subj "/CN=Orla $environment Internal CA" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" \
  -keyout internal-ca.key -out internal-ca.crt 2>/dev/null
chmod 0644 internal-ca.crt

for host in postgres redis; do
  openssl req -new -newkey rsa:3072 -nodes -subj "/CN=$host" -keyout "$host.key" -out "$host.csr" 2>/dev/null
  printf 'subjectAltName=DNS:%s\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n' \
    "$host" >"$host.ext"
  openssl x509 -req -CA internal-ca.crt -CAkey internal-ca.key -CAcreateserial -days 365 \
    -in "$host.csr" -extfile "$host.ext" -out "$host.crt" 2>/dev/null
done

echo "Infraestrutura local inicializada. Guarde internal-ca.key no cofre e instale apenas o certificado publico do backup."
