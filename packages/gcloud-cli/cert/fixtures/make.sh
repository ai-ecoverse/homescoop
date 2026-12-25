#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
ca='basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n'
leaf='basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid\n'
key() { openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out "$work/$1.key"; }
for name in ca other; do
  key "$name"
  openssl req -new -key "$work/$name.key" -subj "/CN=gcloud-cli cert $name" |
    openssl x509 -req -signkey "$work/$name.key" -days 9000 -extfile <(printf "$ca") -out "$name.pem"
done
while read -r name san; do
  key "$name"
  openssl req -new -key "$work/$name.key" -subj "/CN=$name" |
    openssl x509 -req -CA ca.pem -CAkey "$work/ca.key" -CAserial "$work/serial" -CAcreateserial -days 9000 -extfile <(printf "${leaf}subjectAltName=DNS:%s\n" "$san") -out "$work/$name.crt"
  cat "$work/$name.key" "$work/$name.crt" >"$name.pem"
done <<<'good *.googleapis.com
wrong *.example.test'
