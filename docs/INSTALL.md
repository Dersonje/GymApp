# Installing Gym Tracker

Two ways in: run `./install.sh`, or follow [Manual install](#manual-install) step by step. Both
end in the same place: a Node server under a systemd **user** service (no root), one SQLite
file, a local HTTPS certificate, and nightly backups.

## What you are setting up

| Part | What it is | Set up by |
|---|---|---|
| Server | one Node process, `server/index.mjs`, kept running by systemd | `install.sh`, or manual steps 1-3 and 6 |
| Database | one SQLite file, `gym.db`; no database server | created on first start, filled by `bin/gym seed` (manual step 4) |
| Web app | static files in `web/dist`, served by the same Node process; no nginx or Apache needed | `npm run build` (manual step 2), then [Phone setup](#phone-setup) |

On a fresh Debian or Ubuntu server, install the basics first:
```bash
sudo apt update && sudo apt install -y git curl openssl tar xz-utils
```
Run everything else as a normal user, not root.

**Already running Gym Tracker on this machine?** Running `install.sh` again as the same user upgrades
that install: it backs up the database, then keeps it. To try a second copy without touching the first,
see [Trying it next to an existing install](#trying-it-next-to-an-existing-install).

## Bill of materials

### Hardware
| Item | Requirement | Notes |
|---|---|---|
| Server | Any always-on Linux machine, x86_64 or arm64 | A Raspberry Pi 4/5, an old laptop, a NAS that runs systemd, or a small VM |
| Memory | 512 MB free | The server uses ~30 MB |
| Disk | ~150 MB without the OED GIFs, ~550 MB with them, plus a few MB of data per year | Backups: 30 × the DB size (≈1–2 MB each) |
| Network | Wired or Wi-Fi on the same LAN as your phone | A DHCP reservation (fixed IP) on your router is strongly recommended |
| Phone | iPhone (Safari) or Android (Chrome) | Used as a home-screen web app |

### Software
| Component | Version | Why | Where it comes from |
|---|---|---|---|
| Linux with systemd | any current distro | runs the app at boot as user services | your OS |
| Node.js | **24 LTS or newer** | server runtime; `node:sqlite` is built in | `install.sh` downloads the official build if missing (checksum-verified, into `~/.local/share/gymapp`) |
| npm | ships with Node | installs dependencies | with Node |
| openssl | any | creates the local CA and server certificate | your OS (`apt install openssl`) |
| tar, xz, curl | any | unpacking Node / downloading it | your OS |
| git | any | getting and updating the code | your OS |
| sharp | optional npm dependency | thumbnails for the GIF library list | installed by `npm ci` when the platform has a prebuilt binary; the list falls back to the GIF without it |

### No database server

There's no PostgreSQL or MySQL to set up. The database is **SQLite, built into Node** (`node:sqlite`):
a single file, `gym.db`, in WAL mode (so you'll also see `gym.db-wal` and `gym.db-shm` next to it
while the server runs). The server creates the whole schema itself on first start
(`server/db.mjs`: `CREATE TABLE IF NOT EXISTS …`, plus in-place column additions for upgrades).
There's nothing to create, grant or migrate by hand.

| Table | Holds |
|---|---|
| `exercises` | shared exercise library (from the open datasets + the app's own) |
| `users` | profiles |
| `session_templates`, `template_exercises`, `schedule` | the lifting program and the weekly layout |
| `workouts`, `workout_sets` | logged sessions and sets (incl. timed holds, runs, tape readings) |
| `run_plan` | planned runs by week / day |
| `foods`, `food_log`, `body_weight`, `settings` | nutrition, weigh-ins, per-profile settings |
| `applied_writes` | idempotency ledger for replayed offline writes (pruned after 30 days) |

### Network ports
| Port | Protocol | Used for |
|---|---|---|
| 8080 (`PORT`) | HTTP | downloading the CA certificate onto the phone; fallback access |
| 8443 (`HTTPS_PORT`) | HTTPS | the app itself. iOS only allows offline mode and screen wake lock over HTTPS |

Outbound internet is needed only during install and upgrades: npm packages, Node, and the
exercise datasets from GitHub.

## Quick install

```bash
git clone https://github.com/Dersonje/GymApp.git ~/gymapp && cd ~/gymapp
./install.sh
```

Useful options (`./install.sh --help` lists them all):

| Option | Effect |
|---|---|
| `--ip 192.168.1.20` | the address phones will use (default: the machine's first LAN address); written into the certificate |
| `--profile-name Alex` | name of the first profile |
| `--no-program` | start with no lifting templates instead of `programs/example.json` |
| `--program my-program.json` | start from your own exported program |
| `--run-plan plans/example-run-plan.json --start 2027-03-01` | also load a run plan starting that Monday |
| `--no-oed` | skip the Open Exercises Dataset (678 exercises, ~300 MB of GIFs) |
| `--data-dir`, `--tls-dir` | put data or certificates somewhere else (e.g. a bigger disk) |
| `--port`, `--https-port`, `--bind` | change ports or the listen address |

The script:
1. checks for Node 24+, and offers to download it if missing
2. runs `npm ci` and builds the web app
3. writes `~/.config/gymapp/gymapp.env`
4. backs up any existing database, then seeds the library, program and settings. Seeding only
   adds what's missing and never replaces your data.
5. creates the local CA and server certificate
6. installs and starts the systemd user units, and enables linger
7. installs two git hooks: a personal-information check before each commit, and that check plus the
   tests before each push
8. waits for the server and prints the phone steps

Re-running it is safe, and it's also how you upgrade.

## Manual install

Everything `install.sh` does, by hand. The paths below are the defaults; change them freely.

### 1. Node 24
Use your distro's package if it is 24+, [nvm](https://github.com/nvm-sh/nvm), or the official
tarball from <https://nodejs.org/dist/latest-v24.x/> (check it against `SHASUMS256.txt`). Confirm
with `node -v`.

### 2. Code, dependencies, build
```bash
git clone https://github.com/Dersonje/GymApp.git ~/gymapp && cd ~/gymapp
(cd server && npm ci)
(cd web && npm ci && npm run build)        # produces web/dist, which the server serves
```

### 3. Settings
```bash
mkdir -p ~/.config/gymapp && chmod 700 ~/.config/gymapp
cp gymapp.env.example ~/.config/gymapp/gymapp.env
$EDITOR ~/.config/gymapp/gymapp.env          # paths, LAN IP, ports, GYM_NODE
```
The server reads its settings **only from environment variables** (`server/config.mjs`):
- systemd passes the file in with `EnvironmentFile=`
- `bin/gym` sources it for maintenance commands
- with neither, everything defaults to `./data` and `./tls` inside the checkout

### 4. Database and exercise library
```bash
bin/gym seed                         # library + example program + defaults for the first profile
# options: --no-program | --program FILE, --run-plan FILE [--start YYYY-MM-DD], --no-oed, --no-images
```
This creates `gym.db` with its schema, downloads the pinned exercise datasets, checks their
checksums against `library/sources.json`, downloads the demo images (~390 MB with OED), and
loads `programs/example.json`.

### 5. HTTPS certificate
```bash
bin/gym tls-init                     # local CA (10 years) + server certificate for GYM_TLS_IP
```
`ca.key` never leaves `GYM_TLS_DIR` (mode 700). If the server's IP changes, run
`bin/gym tls-renew <new-ip>` and update `GYM_TLS_IP`. Phones keep trusting the CA, so they don't
need to reinstall anything.

### 6. systemd user services
Fill in the templates in `deploy/systemd/` and install them:
```bash
mkdir -p ~/.config/systemd/user
for f in deploy/systemd/*.in; do
  sed -e "s#@APP_DIR@#$PWD#g" -e "s#@NODE@#$(command -v node)#g" \
      -e "s#@ENV_FILE@#$HOME/.config/gymapp/gymapp.env#g" "$f" > ~/.config/systemd/user/$(basename "$f" .in)
done
systemctl --user daemon-reload
systemctl --user enable --now gymapp.service gymapp-backup.timer gymapp-tls.timer
sudo loginctl enable-linger "$USER"      # start at boot without logging in (once)
```
| Unit | Does |
|---|---|
| `gymapp.service` | the server (`server/index.mjs`), restarted on failure |
| `gymapp-backup.timer` → `.service` | 03:30 daily: `VACUUM INTO` snapshot, integrity-checked, newest 30 kept |
| `gymapp-tls.timer` → `.service` | Jan 15 yearly: renews the server certificate and restarts the app |

No systemd? Run `set -a; . ~/.config/gymapp/gymapp.env; set +a; node server/index.mjs` under
any supervisor you like, and schedule `node scripts/backup.mjs` daily.

### 7. Check that it works
```bash
bin/gym status                                         # service state, URLs, where the data is
curl -s http://127.0.0.1:8080/api/settings             # JSON: the server and database are up
curl -s http://127.0.0.1:8080/ | grep -i '<title>'     # the web app is being served
```
Then open `http://<server-ip>:8080` in a browser on the same network, and do the [Phone setup](#phone-setup).

## Trying it next to an existing install

Use a separate checkout, settings file, data folder, certificate folder and ports, and leave systemd out
of it. The service names are fixed, so a second systemd install under the same user would replace the first.
```bash
git clone https://github.com/Dersonje/GymApp.git ~/gymapp-test && cd ~/gymapp-test
export GYM_ENV_FILE="$HOME/gymapp-test-data/gymapp.env"
mkdir -p ~/gymapp-test-data
./install.sh --no-systemd --no-images --data-dir ~/gymapp-test-data/data \
  --tls-dir ~/gymapp-test-data/tls --port 18080 --https-port 18443
set -a; . "$GYM_ENV_FILE"; set +a
"$GYM_NODE" server/index.mjs                           # Ctrl+C stops it
```
Set `GYM_ENV_FILE` **before** running anything: without it, `install.sh` and `bin/gym` use the real
install's settings and database. When you're done, close that terminal and delete `~/gymapp-test` and
`~/gymapp-test-data`.

## Networking

- **Fixed address.** Reserve the server's IP in your router's DHCP settings. The certificate
  names that IP, so if it changes, run `bin/gym tls-renew <ip>` and re-add the home-screen icon
  from the new URL.
- **Firewall.** Allow the two ports from your LAN only. With `ufw`:
  ```bash
  sudo ufw allow from 192.168.1.0/24 to any port 8080,8443 proto tcp
  ```
  (use your LAN's subnet). With `firewalld`, add the ports to a zone bound to the LAN interface.
- **Listen address.** `BIND_HOST=0.0.0.0` listens on every interface. Set it to the LAN
  address to keep the app off other interfaces, or `127.0.0.1` behind a reverse proxy.
- **Away from home.** Don't port-forward the app; there's no login. Join the server and the
  phone to a VPN (Tailscale, WireGuard), then use the server's VPN address. Pass it as `--ip`,
  or add it with `bin/gym tls-renew <vpn-ip>`.
- **Name instead of IP.** The certificate also covers the hostname `gym.lan`. Point a local DNS
  record at the server and you can use `https://gym.lan:8443`.

## Phone setup

**iPhone:**
1. In Safari, open `http://<server-ip>:8080/ca.crt` → **Allow**, then go to Settings →
   *Profile Downloaded* → **Install**.
2. Settings → General → About → **Certificate Trust Settings** → turn on *Gym Tracker Local CA*.
3. In Safari, open `https://<server-ip>:8443` → Share → **Add to Home Screen**.

**Android (Chrome):** open `http://<server-ip>:8080/ca.crt`, install it as a CA certificate under
Settings → Security → Encryption & credentials, then open `https://<server-ip>:8443` → menu →
**Install app**.

Then in the app, go to **Settings** and enter body weight, height, age and sex, so calorie targets
are computed instead of using the fallbacks.

## Backups and restore

- Nightly backups go to `$GYM_DATA_DIR/backups/gym-YYYY-MM-DD.db`. They're plain SQLite files,
  safe to copy anywhere.
- `bin/gym backup` takes one now; `bin/gym backup --tag before-change` takes one that's never
  pruned.
- `bin/gym restore <file>`:
  1. checks the backup's integrity
  2. stops the service
  3. saves the current database as `backups/pre-restore-*.db`, so the restore can be undone
  4. swaps the backup in and restarts the service
- **Copy backups off the machine.** They live on the same disk as the database. A daily `rsync`
  of the `backups/` folder to another computer or a NAS is enough.
- **Moving to a new machine:**
  1. Install there with `./install.sh --no-program`.
  2. Stop the service: `systemctl --user stop gymapp`.
  3. Run `bin/gym restore <a backup copied from the old machine>`.
  4. Copy the old `tls/` folder across too, if you want phones to keep their trust.
- `/api/export` (the Settings page) downloads one profile as JSON.

## Upgrading

```bash
cd ~/gymapp && git pull && ./install.sh
```
The installer:
- backs up the database before anything else
- rebuilds the app and refreshes the units
- adds any new library exercises (insert-only)
- leaves your program and history alone

Schema changes are applied by the server on start.

## Uninstall

```bash
systemctl --user disable --now gymapp.service gymapp-backup.timer gymapp-tls.timer
rm ~/.config/systemd/user/gymapp*.service ~/.config/systemd/user/gymapp*.timer
systemctl --user daemon-reload
```
The data stays in `~/.local/share/gymapp` and `~/.config/gymapp` until you delete those folders
yourself.

## Troubleshooting

| Symptom | Check |
|---|---|
| Phone can't connect | `bin/gym status`; same Wi-Fi?; firewall allows 8080/8443 from the LAN?; `curl -k https://<ip>:8443/api/settings` on the server |
| Certificate warning in Safari | the CA trust toggle (phone step 2) is off, or the IP changed (`bin/gym tls-renew <ip>`) |
| Service won't start | `bin/gym logs`. Usually `GYM_NODE` points to a Node older than 24, or a port is in use |
| Doesn't start after reboot | `loginctl show-user $USER -p Linger` must say `yes` |
| Library list shows GIFs instead of thumbnails | `sharp` didn't install for this platform. It's harmless; re-run `bin/gym library-install` after fixing |
| Something went wrong after a change | `bin/gym restore` with the newest `pre-install-*` or nightly backup |

## For contributors: keeping personal data out of the repo

- Your data never lives in the checkout by default (`~/.local/share/gymapp`). If you keep it in
  `./data` anyway, it's git-ignored, but `git clean -x` would delete it.
- Put your own terms (name, domain, race names) in `~/.config/gymapp/pii-denylist`, one regex per
  line. `scripts/check-pii.sh` runs on every commit; run `bin/gym check-pii --history` before
  pushing. Known-safe matches go in `.pii-allow`.
- Share a program with `bin/gym program-export --no-notes`, or read the notes first; they're free
  text.
