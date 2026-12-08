#!/usr/bin/env bash
# Issue a new server (leaf) certificate from the local CA, then restart gymapp
# if it is running. Run yearly by gymapp-tls.timer; run by hand after the
# server's LAN address changes.
#
#   scripts/tls-renew.sh [LAN-IP] [--no-restart]
#
# IP: argument, else $GYM_TLS_IP, else the first address from `hostname -I`.
# Files: $GYM_TLS_DIR (default <repo>/tls). The CA comes from tls-init.sh.
set -euo pipefail
RESTART=1; ARGS=()
for a in "$@"; do [ "$a" = --no-restart ] && RESTART=0 || ARGS+=("$a"); done
set -- "${ARGS[@]+"${ARGS[@]}"}"
DIR="${GYM_TLS_DIR:-$(cd "$(dirname "$0")/.." && pwd)/tls}"
IP="${1:-${GYM_TLS_IP:-$(hostname -I | awk '{print $1}')}}"
HOST="$(hostname)"
cd "$DIR"
[ -f ca.key ] && [ -f ca.crt ] || { echo "CA missing in $DIR (run scripts/tls-init.sh)" >&2; exit 1; }
umask 077
openssl req -new -newkey rsa:2048 -nodes -keyout server.key.new -out server.csr -subj "/CN=gym.lan" 2>/dev/null
printf 'subjectAltName=IP:%s,DNS:%s,DNS:gym.lan\nextendedKeyUsage=serverAuth\nkeyUsage=digitalSignature,keyEncipherment\nbasicConstraints=CA:FALSE\n' "$IP" "$HOST" > server.ext
# iOS caps user-trusted leaf certs at 825 days
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 825 -sha256 -extfile server.ext -out server.crt.new 2>/dev/null
mv server.key.new server.key && mv server.crt.new server.crt && chmod 600 server.key && rm -f server.csr
chmod 644 server.crt ca.crt
echo "leaf cert issued for IP:$IP DNS:$HOST,gym.lan — expires $(openssl x509 -in server.crt -noout -enddate | cut -d= -f2)"
if [ "$RESTART" = 1 ] && systemctl --user is-active --quiet gymapp 2>/dev/null; then systemctl --user restart gymapp && echo "gymapp restarted"; fi
