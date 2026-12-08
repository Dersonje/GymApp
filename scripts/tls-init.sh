#!/usr/bin/env bash
# Create the local certificate authority (10 years) and a first server
# certificate. Phones install ca.crt once (served at http://<ip>:<PORT>/ca.crt)
# and then trust every leaf tls-renew.sh issues. Never overwrites an existing CA,
# and never restarts a running gymapp (install.sh starts the service itself).
#
#   scripts/tls-init.sh [LAN-IP]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
DIR="${GYM_TLS_DIR:-$HERE/../tls}"
mkdir -p "$DIR" && chmod 700 "$DIR"
cd "$DIR"
if [ -f ca.key ] && [ -f ca.crt ]; then
  echo "CA already present in $DIR (kept; expires $(openssl x509 -in ca.crt -noout -enddate | cut -d= -f2))"
else
  umask 077
  openssl req -x509 -newkey rsa:3072 -nodes -keyout ca.key -out ca.crt -days 3650 -sha256 \
    -subj "/CN=Gym Tracker Local CA" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
  chmod 600 ca.key && chmod 644 ca.crt
  echo "local CA created in $DIR"
fi
[ -f server.crt ] && [ -f server.key ] && [ -z "${1:-}" ] && { echo "server certificate already present (renew with scripts/tls-renew.sh)"; exit 0; }
exec "$HERE/tls-renew.sh" "$@" --no-restart
