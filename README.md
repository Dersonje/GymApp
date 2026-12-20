# Gym Tracker

A self-hosted workout, running and nutrition tracker for your home network, used from a
phone as a home-screen web app (PWA) that keeps working offline. One small Node server, one
SQLite file, no cloud account.

- **Lifting player**: supersets, rest timer that survives screen lock, plate math, PR
  detection, one RIR per exercise, automatic double progression (reps first, then weight,
  gated on RIR), in-session swaps ranked by muscle overlap.
- **Evidence-based muscle accounting**: every exercise is credited per muscle from growth
  and EMG studies (`web/src/activation.mjs`, ~275 DOI-verified papers). The same model drives the
  library, the swap diff, the body map and weekly volume.
- **Library**: ~1,400 exercises with demo photos/GIFs from two open datasets, rep-range
  suggestions per movement class, search by muscle.
- **Running plan** with races and a repeating maintenance cycle, so it never runs out.
- **Nutrition**: per-day calorie and macro targets computed from BMR, NEAT, planned miles
  and lifting, with the weekly deficit spread across days.
- **Tape measurements**, session-duration trends, calendar review of past sessions.
- **Profiles**: several people can share one install; each profile's data is separate.

## Install

On any always-on Linux box with systemd (a Raspberry Pi 4/5 is plenty):

```bash
git clone https://github.com/Dersonje/GymApp.git gymapp && cd gymapp
./install.sh                     # see ./install.sh --help for options
```

It downloads Node 24 if needed, builds the app, creates the database and exercise
library, makes a local HTTPS certificate, installs systemd user services, and prints the
three phone steps. **[docs/INSTALL.md](docs/INSTALL.md)** has the parts list (BOM),
what each step does, how to do it all by hand, networking and firewall notes, backup and
restore, upgrades and troubleshooting.

There is **no login**: anyone who can reach the port can read and change everything.
Keep it on your LAN, and never port-forward it. Use a VPN such as Tailscale or WireGuard
for access away from home.

## Your data stays out of git

The repository holds code, the example program and the research behind it, and nothing
else. Everything personal lives outside the checkout:

| What | Where (default) |
|---|---|
| database (workouts, food, body weight, settings, your program) | `~/.local/share/gymapp/data/gym.db` |
| nightly backups (30 kept) | `~/.local/share/gymapp/data/backups/` |
| exercise images and library downloads | `~/.local/share/gymapp/data/` |
| local CA + server certificate | `~/.local/share/gymapp/tls/` |
| machine settings (paths, ports, LAN IP) | `~/.config/gymapp/gymapp.env` |

`scripts/check-pii.sh` (installed as a pre-commit hook) scans for private IPs, e-mail
addresses, home paths, and terms from a denylist you keep outside the repo in
`~/.config/gymapp/pii-denylist`. Run `bin/gym check-pii --history` before pushing anywhere.

## Programs and run plans are files

- `programs/example.json` is a 4-day upper/lower split plus an optional off-calendar Gap Day,
  with progression rules in the notes and no weights. The app prefills untrained baselines
  from your body weight, then progresses from your own logged sets.
- `plans/example-run-plan.json` is a half-marathon tune-up, then a marathon, then a build to a
  repeating 75 mi/week maintenance cycle. It's optional.
- `bin/gym program-export` / `program-import` and `bin/gym run-plan-export` / `run-plan-import`
  move your own plan between installs, or let you share it. Exports contain only the plan, never
  history, though the notes are free text.

## Layout

```
server/        Express + node:sqlite API; serves web/dist. config.mjs = every setting (env vars only)
web/           Vite + React + TypeScript PWA. web/src/*.mjs modules are shared with the server
scripts/       seed, library-install, program/run-plan import/export, backup, restore,
               tls-init/renew, check-pii, tests (*.test.mjs, run with bin/gym test)
library/       pinned upstream sources (commit + sha256), OED id list, audited corrections
programs/      example program        plans/   example run plan
deploy/        systemd unit templates (filled in by install.sh)
bin/gym        maintenance commands with this machine's settings (bin/gym help)
docs/          INSTALL.md, IOS-APP-PLAN.md (native-app options), evidence-2026-12/ (research archive)
```

Exercise data: [free-exercise-db](https://github.com/yuhonas/free-exercise-db) (public domain)
and the [Open Exercises Dataset](https://github.com/laurentwu/open-exercises-dataset) by
Laurent Wu (CC BY 4.0, credited on each of its cards). Both are downloaded at install time and
not stored in this repo.

## How it works

### Profiles
Every table except `exercises` is per-profile (`user_id`, `ON DELETE CASCADE`); the library and
its images are shared. The client sends the active profile as `X-User-Id` (`web/src/profile.ts`,
per device); a missing or unknown id falls back to the first profile. Offline caches are
namespaced per profile, and queued writes replay under the profile that made them. A new profile
starts empty (blank week, fallback targets). `/api/export` downloads one profile's data.
Scripts take `--profile <name>` and otherwise use the first profile.

### Offline
Reads are cached (Workbox + an IndexedDB mirror). Writes go into an IndexedDB queue
(`web/src/offline.ts`) and replay with a `client_id`, so the server applies each one exactly once
even if a response was lost. Workouts started offline get `local-*` ids that are remapped on
sync. Every request has an abort timeout, because some phone VPNs report `navigator.onLine`
while silently dropping traffic.

### Calorie & macro targets
`TDEE = BMR × NEAT + running + lifting`, computed per day (`web/src/energy.mjs`, wrapped by
`server/targets.mjs`):
- BMR from Mifflin–St Jeor (body weight on that date, height, age, sex)
- running = `run_kcal_per_lb_mile` × weight × that day's planned miles
- lifting = a MET estimate on lift days

The goal rate's deficit is taken out of the week and scaled across days, with a floor of 95% of
BMR × NEAT. Protein is g/kg, fat a share of calories, carbs the remainder. The same `energy.mjs`
runs in the browser to recompute after a weight logged offline. Until height, age and sex are
set, the fixed fallback targets apply.

### Run plan
Rows in `run_plan` are numbered by week relative to the plan's start Monday (the
`marathon_start_date` setting). Weeks past the last row wrap into the cycle starting at
`maintenance_cycle_start` (`runForDate` in `server/index.mjs`). Today shows a countdown to
the next race; Settings summarizes the plan.

### Supersets, swaps, progression
- Slots sharing `superset_group` alternate in the player (`web/src/supersets.ts`), and the
  round's rest is the longest member's.
- Swapping an exercise in the player rewrites that slot, and ↩ Revert restores it.
- Progression (`web/src/startingWeights.ts`):
  - At an average RIR of 2+, the reps climb toward the top of the range, then one weight
    increment.
  - Under RIR 2, or with RIR not logged, the session repeats.
  - Two misses at the same weight deload about 10%.
  - Timed holds add 5 s; bodyweight lifts add reps.
- The same exercise in two templates shares its history.

### Tape measurements
A Measurements template walks through ten girth sites. Each site is a library exercise with no
muscles, so it never reaches volume or the body map, and has an SVG diagram drawn by
`scripts/_measurements.mjs`. Readings are `workout_sets.measure_in`; bilateral sites log left
then right.

### Phone (HTTPS)
iOS only allows the service worker (offline, instant launch) and Wake Lock over HTTPS, so the
server also listens on `HTTPS_PORT` with a certificate from a local CA. The phone installs that
CA once, from `http://<server>:<PORT>/ca.crt`. The leaf certificate lasts 825 days (the iOS
maximum) and a yearly timer renews it. See [docs/IOS-APP-PLAN.md](docs/IOS-APP-PLAN.md) for
native-app options.

## Develop

```bash
bin/gym test                       # all scripts/*.test.mjs; throwaway databases only
cd web && npm run dev              # Vite dev server (proxy /api to a running server)
cd web && npm run build && bin/gym restart
```

Before you commit:
1. Look at what will be published: `git status`, then `git diff --staged`.
2. Use made-up names, weights and body stats in tests, examples and screenshots. The automatic
   checks can't tell real numbers from invented ones.
3. Keep each commit to one change, and use a branch and pull request for bigger ones.

`install.sh` sets up git hooks that check for personal information before each commit, and run that
check over the whole history plus the tests before each push. GitHub Actions
(`.github/workflows/ci.yml`) builds the app, runs the tests and scans for secrets on every push to
`main` and every pull request. If a secret is ever pushed, replace it; deleting the commit isn't enough.

Tests build a fixture library from the pinned sources (cached in `.cache/`) and never read an
install's database. Pure logic sits in import-free modules (`web/src/workoutReview.ts`,
`startingWeights.ts`, `planSummary.ts`, …) so Node can test it directly.

Research sources for the program and the targets are in `web/src/muscleData.ts`,
`web/src/repRanges.mjs` and `docs/evidence-2026-12/`.

## License

The code is under the [GNU General Public License v3.0](LICENSE). The exercise datasets keep their own
licenses, listed above.
