#!/usr/bin/env bash
# Gym Tracker installer: one command to set up (or upgrade) an install on a Linux
# machine with systemd. No root needed. Re-running it is the upgrade path
# (after `git pull`): dependencies, build, units and settings are refreshed,
# and an existing database is backed up first and never replaced.
#
#   ./install.sh [options]
#
#   --data-dir DIR        database, backups, images        (default ~/.local/share/gymapp/data)
#   --tls-dir DIR         local CA + certificate           (default ~/.local/share/gymapp/tls)
#   --ip ADDR             LAN address phones will use      (default: first of `hostname -I`)
#   --port N              HTTP port                        (default 8080)
#   --https-port N        HTTPS port                       (default 8443)
#   --bind ADDR           listen address                   (default 0.0.0.0)
#   --profile-name NAME   first profile's name             (default Me)
#   --program FILE        starter program                  (default programs/example.json)
#   --no-program          start with no lifting templates
#   --run-plan FILE       also load a run plan, e.g. plans/example-run-plan.json
#   --start YYYY-MM-DD    Monday the run plan starts       (default next Monday)
#   --no-oed              skip the Open Exercises Dataset (~300 MB of GIFs; 678 extra exercises)
#   --no-images           no exercise images at all
#   --adopt               use an existing data dir as is: no seeding, no library changes
#   --no-systemd          don't install or start systemd units
#   --node PATH           Node 24+ binary to use
#   --yes                 don't ask (download Node automatically if needed)
#
# Settings are written to ~/.config/gymapp/gymapp.env (kept on re-runs; flags
# override). See docs/INSTALL.md for what each step does by hand.
set -euo pipefail

APP_DIR="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
CONF_DIR="$HOME/.config/gymapp"
ENV_FILE="${GYM_ENV_FILE:-$CONF_DIR/gymapp.env}"
UNIT_DIR="$HOME/.config/systemd/user"
NODE_MAJOR=24

say()  { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[33mwarning:\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }
ask()  { [ "$YES" = 1 ] && return 0; read -r -p "$1 [y/N] " a; [[ "$a" =~ ^[Yy] ]]; }

# ---------- settings: existing file first, then flags ----------
GYM_DATA_DIR=""; GYM_TLS_DIR=""; GYM_TLS_IP=""; PORT=""; HTTPS_PORT=""; BIND_HOST=""; GYM_PROFILE_NAME=""; GYM_NODE=""
if [ -f "$ENV_FILE" ]; then set -a; . "$ENV_FILE"; set +a; fi

PROGRAM="$APP_DIR/programs/example.json"; NO_PROGRAM=0; RUN_PLAN=""; START=""
NO_OED=0; NO_IMAGES=0; ADOPT=0; NO_SYSTEMD=0; YES=0
while [ $# -gt 0 ]; do
  case "$1" in
    --data-dir) GYM_DATA_DIR="$2"; shift ;;
    --tls-dir) GYM_TLS_DIR="$2"; shift ;;
    --ip) GYM_TLS_IP="$2"; shift ;;
    --port) PORT="$2"; shift ;;
    --https-port) HTTPS_PORT="$2"; shift ;;
    --bind) BIND_HOST="$2"; shift ;;
    --profile-name) GYM_PROFILE_NAME="$2"; shift ;;
    --program) PROGRAM="$2"; shift ;;
    --no-program) NO_PROGRAM=1 ;;
    --run-plan) RUN_PLAN="$2"; shift ;;
    --start) START="$2"; shift ;;
    --no-oed) NO_OED=1 ;;
    --no-images) NO_IMAGES=1 ;;
    --adopt) ADOPT=1 ;;
    --no-systemd) NO_SYSTEMD=1 ;;
    --node) GYM_NODE="$2"; shift ;;
    --yes|-y) YES=1 ;;
    -h|--help) sed -n '2,31p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $1 (see --help)" ;;
  esac
  shift
done
abspath() { case "$1" in /*) echo "$1" ;; "~"*) echo "$HOME${1:1}" ;; *) echo "$PWD/$1" ;; esac; }
GYM_DATA_DIR="$(abspath "${GYM_DATA_DIR:-$HOME/.local/share/gymapp/data}")"
GYM_TLS_DIR="$(abspath "${GYM_TLS_DIR:-$HOME/.local/share/gymapp/tls}")"
GYM_TLS_IP="${GYM_TLS_IP:-$(hostname -I 2>/dev/null | awk '{print $1}')}"
PORT="${PORT:-8080}"; HTTPS_PORT="${HTTPS_PORT:-8443}"; BIND_HOST="${BIND_HOST:-0.0.0.0}"
GYM_PROFILE_NAME="${GYM_PROFILE_NAME:-Me}"
[ -n "$RUN_PLAN" ] && RUN_PLAN="$(abspath "$RUN_PLAN")"
PROGRAM="$(abspath "$PROGRAM")"
case "$GYM_DATA_DIR" in "$APP_DIR"/*) warn "the data dir is inside the checkout: 'git clean -x' would delete it" ;; esac

# ---------- 1. prerequisites ----------
say "Checking prerequisites"
[ "$(uname -s)" = Linux ] || die "Linux only (systemd user services)"
for c in openssl tar; do command -v "$c" >/dev/null || die "missing '$c' — install it with your package manager"; done
if [ "$NO_SYSTEMD" = 0 ]; then
  command -v systemctl >/dev/null && systemctl --user show-environment >/dev/null 2>&1 \
    || die "no systemd user session here (use --no-systemd and start server/index.mjs yourself)"
fi
node_ok() { [ -n "$1" ] && [ -x "$1" ] && "$1" -e "process.exit(+process.versions.node.split('.')[0] >= $NODE_MAJOR ? 0 : 1)" 2>/dev/null; }
pick_node() {
  for n in "$GYM_NODE" "$(command -v node 2>/dev/null || true)" $(ls -d "$HOME"/.local/share/gymapp/node-v*/bin/node "$HOME"/.nvm/versions/node/v*/bin/node 2>/dev/null | sort -V -r); do
    node_ok "$n" && { echo "$n"; return 0; }
  done
  return 1
}
download_node() {
  local arch; case "$(uname -m)" in x86_64) arch=x64 ;; aarch64|arm64) arch=arm64 ;; *) die "no Node build for $(uname -m)" ;; esac
  command -v curl >/dev/null || die "curl is needed to download Node"
  local base="https://nodejs.org/dist/latest-v$NODE_MAJOR.x" sums file dest
  sums="$(curl -fsSL "$base/SHASUMS256.txt")" || die "could not reach nodejs.org"
  file="$(printf '%s\n' "$sums" | awk '{print $2}' | grep -E "^node-v$NODE_MAJOR\.[0-9.]+-linux-$arch\.tar\.xz$" | head -1)"
  [ -n "$file" ] || die "no linux-$arch tarball listed"
  dest="$HOME/.local/share/gymapp/${file%.tar.xz}"
  local tmp; tmp="$(mktemp -d)"
  curl -fsSL -o "$tmp/$file" "$base/$file"
  (cd "$tmp" && printf '%s\n' "$sums" | grep " $file\$" | sha256sum -c --quiet -) || die "Node download failed its checksum"
  mkdir -p "$(dirname "$dest")" && tar -xJf "$tmp/$file" -C "$(dirname "$dest")" && rm -rf "$tmp"
  echo "$dest/bin/node"
}
if ! GYM_NODE="$(pick_node)"; then
  ask "Node $NODE_MAJOR+ was not found. Download the official build into ~/.local/share/gymapp (no root, checksum-verified)?" \
    || die "install Node $NODE_MAJOR+ (or pass --node PATH) and re-run"
  GYM_NODE="$(download_node)"
  node_ok "$GYM_NODE" || die "downloaded Node does not run"
fi
NODE_BIN="$(dirname "$GYM_NODE")"
export PATH="$NODE_BIN:$PATH"
echo "node $("$GYM_NODE" -v) at $GYM_NODE"
[ -n "$GYM_TLS_IP" ] || die "could not work out the LAN address: pass --ip"

# ---------- 2. dependencies + build ----------
say "Installing dependencies and building the web app"
export PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
(cd "$APP_DIR/server" && npm ci --no-audit --no-fund --loglevel=error)
(cd "$APP_DIR/web" && npm ci --no-audit --no-fund --loglevel=error && npm run build --silent >/dev/null)
echo "built web/dist"

# ---------- 3. settings file ----------
say "Writing settings to $ENV_FILE"
mkdir -p "$CONF_DIR" && chmod 700 "$CONF_DIR"
[ -f "$ENV_FILE" ] && cp -p "$ENV_FILE" "$ENV_FILE.bak"
umask 077
cat > "$ENV_FILE" <<EOF
# gymapp settings for this machine (written by install.sh; see gymapp.env.example).
# Read by the systemd units (EnvironmentFile=) and by bin/gym.
GYM_DATA_DIR="$GYM_DATA_DIR"
GYM_TLS_DIR="$GYM_TLS_DIR"
GYM_TLS_IP="$GYM_TLS_IP"
PORT="$PORT"
HTTPS_PORT="$HTTPS_PORT"
BIND_HOST="$BIND_HOST"
GYM_PROFILE_NAME="$GYM_PROFILE_NAME"
GYM_NODE="$GYM_NODE"
EOF
umask 022
set -a; . "$ENV_FILE"; set +a
cat "$ENV_FILE" | grep -v '^#'

# ---------- 4. data ----------
mkdir -p "$GYM_DATA_DIR" && chmod 700 "$GYM_DATA_DIR"
if [ -f "$GYM_DATA_DIR/gym.db" ]; then
  say "Existing database found: taking a backup first"
  "$GYM_NODE" "$APP_DIR/scripts/backup.mjs" --tag pre-install
fi
if [ "$ADOPT" = 1 ]; then
  say "Adopting $GYM_DATA_DIR as is (no seeding)"
  [ -f "$GYM_DATA_DIR/gym.db" ] || die "--adopt needs an existing $GYM_DATA_DIR/gym.db"
else
  say "Setting up the database and exercise library (first run downloads ~390 MB of images)"
  SEED=("$APP_DIR/scripts/seed.mjs")
  [ "$NO_PROGRAM" = 1 ] && SEED+=(--no-program) || SEED+=(--program "$PROGRAM")
  [ -n "$RUN_PLAN" ] && SEED+=(--run-plan "$RUN_PLAN")
  [ -n "$START" ] && SEED+=(--start "$START")
  [ "$NO_OED" = 1 ] && SEED+=(--no-oed)
  [ "$NO_IMAGES" = 1 ] && SEED+=(--no-images)
  "$GYM_NODE" "${SEED[@]}"
fi

# ---------- 5. certificates ----------
say "HTTPS certificate (local CA in $GYM_TLS_DIR)"
"$APP_DIR/scripts/tls-init.sh"

# ---------- 6. systemd ----------
if [ "$NO_SYSTEMD" = 0 ]; then
  say "Installing systemd user units"
  mkdir -p "$UNIT_DIR"
  stamp="$(date +%Y%m%d-%H%M%S)"
  for tpl in "$APP_DIR"/deploy/systemd/*.in; do
    unit="$(basename "$tpl" .in)"
    new="$(sed -e "s#@APP_DIR@#$APP_DIR#g" -e "s#@NODE@#$GYM_NODE#g" -e "s#@ENV_FILE@#$ENV_FILE#g" "$tpl")"
    if [ -f "$UNIT_DIR/$unit" ] && [ "$(cat "$UNIT_DIR/$unit")" != "$new" ]; then
      cp -p "$UNIT_DIR/$unit" "$UNIT_DIR/$unit.bak-$stamp"; echo "kept the old $unit as $unit.bak-$stamp"
    fi
    printf '%s\n' "$new" > "$UNIT_DIR/$unit"
  done
  systemctl --user daemon-reload
  systemctl --user enable --quiet gymapp.service gymapp-backup.timer gymapp-tls.timer
  systemctl --user restart gymapp.service
  systemctl --user start gymapp-backup.timer gymapp-tls.timer
  if [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" != yes ]; then
    loginctl enable-linger "$USER" 2>/dev/null && echo "linger enabled (services start at boot without a login)" \
      || warn "could not enable linger: run 'sudo loginctl enable-linger $USER' so gymapp starts at boot"
  fi
fi

# ---------- 7. repo hygiene ----------
add_hook() { # name, script: never replaces a hook that is already there
  local hook="$APP_DIR/.git/hooks/$1"
  [ -d "$APP_DIR/.git" ] && [ ! -e "$hook" ] || return 0
  mkdir -p "$APP_DIR/.git/hooks"
  printf '#!/bin/sh\nexec "$(git rev-parse --show-toplevel)/scripts/%s"\n' "$2" > "$hook"
  chmod +x "$hook"; echo "$1 hook: scripts/$2"
}
add_hook pre-commit check-pii.sh
add_hook pre-push pre-push.sh

# ---------- 8. check ----------
if [ "$NO_SYSTEMD" = 0 ]; then
  say "Waiting for the server"
  for _ in $(seq 1 50); do
    "$GYM_NODE" -e "fetch('http://127.0.0.1:$PORT/api/settings').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" 2>/dev/null && up=1 && break
    sleep 0.2
  done
  [ "${up:-0}" = 1 ] || die "server did not answer on port $PORT: see 'journalctl --user -u gymapp'"
  echo "server is up"
fi
cat <<EOF

Done. On the phone (same Wi-Fi):
  1. Safari: http://$GYM_TLS_IP:$PORT/ca.crt  -> Allow -> Settings -> Profile Downloaded -> Install
  2. Settings -> General -> About -> Certificate Trust Settings -> turn on "Gym Tracker Local CA"
  3. Safari: https://$GYM_TLS_IP:$HTTPS_PORT  -> Share -> Add to Home Screen
  4. In the app: Settings -> fill in body weight, height, age, sex.
Maintenance: $APP_DIR/bin/gym help    Data: $GYM_DATA_DIR    Backups: nightly 03:30, 30 kept.
EOF
