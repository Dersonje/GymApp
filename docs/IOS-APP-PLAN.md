# Gym Tracker → iPhone app, without a Mac

> Written for the original single-machine setup. Install steps, paths and certificate scripts are now in
> [INSTALL.md](INSTALL.md) (`install.sh`, `bin/gym tls-init` / `tls-renew`); `<server-ip>` is your server's LAN address.


Plan + step-by-step runbook, **v2 (no Mac)** — 2026-08-23.
Server: `~/gymapp` on this box (`<server-ip>:8080`, Express + SQLite, systemd user unit `gymapp`).
v1 of this doc assumed a Mac + Xcode. You don't have one, so that route is gone; everything below is Mac-free.

---

## 0. Where things stand today

| Piece | State | Why it matters |
|---|---|---|
| Home-screen web app (PWA) | **Already works** over `http://<server-ip>:8080` — manifest, Apple meta tags, icons, safe-area CSS | It's the base for the recommended path |
| HTTPS | None — plain HTTP on the LAN | **Blocks** service workers, Screen Wake Lock and Web Push on iOS (all need a secure context) |
| API calls | All through `web/src/api.ts`, honours `localStorage.apiBase` | Ready for a native wrapper if you ever go that way |
| Service worker / offline | None | Blank page when the server is down; no instant launch |
| Source control | `~/gymapp` is **not a git repo** | Needed for Paths 2/3 (CI builds); nice for Path 1 anyway |
| This box | OpenSSL 3.5, Node 24, **no passwordless sudo** (can't bind :443 → use :8443) | Shapes the HTTPS step |

## 1. The decision — three Mac-free paths

| | **Path 1 · App-grade PWA** (recommended) | **Path 2 · Native via cloud build + TestFlight** | **Path 3 · Native, free, sideloaded** |
|---|---|---|---|
| What it is | Keep the home-screen web app; add LAN HTTPS, a service worker, Screen Wake Lock, friendly offline screen | Real Capacitor app built on GitHub's macOS runners, signed with a **paid** Apple Developer account, installed via the TestFlight app | Same cloud build, unsigned; installed from a PC with a free Apple ID (Sideloadly / AltStore on Windows, Sideloader on Linux) |
| Mac needed | No | No | No |
| Cost | $0 | **$99/yr** Apple Developer Program | $0 (needs a PC with USB) |
| Expiry / ritual | Never. Cert auto-renews; phone trusts our CA once (10 yrs) | Builds last 90 days → a **monthly scheduled rebuild** keeps it alive; cert/profile renewed yearly | **7-day** expiry; USB re-sign weekly (AltStore can auto-refresh over Wi-Fi if a PC stays on) |
| Setup effort | Claude 60–90 min on this box · you **3–5 min** on the phone | Claude ~1 h (CI files) · you ~1.5–2 h of Apple/GitHub web clicking + 24–48 h enrollment wait | Claude ~45 min · you ~30 min per install, then weekly |
| Instant launch / offline shell | ✅ | ✅ (bundled) or thin shell | same as 2 |
| Screen stays on mid-set | ✅ (Wake Lock API, iOS 16.4+) | ✅ | ✅ |
| Rest-timer alert with phone locked | Later, via Web Push (iOS 16.4+ home-screen apps) | ✅ local notifications | ✅ |
| Haptics / HealthKit | ❌ | ✅ | ✅ |
| Works away from home | ❌ (Tailscale later, any path) | ❌ | ❌ |

**Recommendation: Path 1 now.** It is the only path where you never touch a signing ritual again, it costs nothing, I can do ~all of it today on this box, and the phone side is three minutes. If you later want haptics/HealthKit, Path 2 reuses everything (its thin shell loads the same HTTPS server, so no ATS hacks). Path 3 exists, but weekly USB re-signing is a worse experience than the PWA.

---

## 2. Path 1 runbook — App-grade PWA

> **Status 2026-08-23:** Path 1 chosen. **Phases 1–2 are done** on the Linux box (commit `892f5c5`): HTTPS on `:8443`
> with the local CA, `/ca.crt` served, yearly renewal timer, service worker, wake lock, offline screen, update bar.
> **Next: Phase 3 on the iPhone** (the ~3-minute part).


Legend: **[LINUX]** this box (Claude runs these) · **[IPHONE]** taps on the phone.

### Prerequisites
- [ ] Router: **DHCP reservation** for `<server-ip>`. The TLS certificate is issued for that IP; if it changes, the cert is regenerated with one command, but the home-screen icon would need re-adding.
- [ ] iPhone on iOS 16.4+ (Wake Lock, Web Push). Anything from the last few years qualifies.
- [ ] Nothing else.

### Phase 1 — HTTPS on the LAN  [LINUX] — ✅ done 2026-08-23
1.1 Create a local Certificate Authority (10 years) and a server certificate (iOS caps user-trusted leaf certs at **825 days**; SAN must carry the IP):
```bash
mkdir -p ~/gymapp/tls && cd ~/gymapp/tls && chmod 700 .
# CA (keep ca.key private; ca.crt is what the phone installs)
openssl req -x509 -newkey rsa:3072 -nodes -days 3650 -sha256 \
  -keyout ca.key -out ca.crt -subj "/CN=Gym Tracker Local CA" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign"
# server leaf, IP + hostname SANs, 825 days
openssl req -new -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=gym.lan"
printf 'subjectAltName=IP:<server-ip>,DNS:<hostname>,DNS:gym.lan\nextendedKeyUsage=serverAuth\nkeyUsage=digitalSignature,keyEncipherment\nbasicConstraints=CA:FALSE\n' > server.ext
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 825 -sha256 -extfile server.ext -out server.crt
chmod 600 ca.key server.key
```
1.2 Serve HTTPS from the same Express app: `node:https` on **8443** next to the existing 8080 listener (`TLS_CERT`/`TLS_KEY`/`HTTPS_PORT` env in the systemd unit). Add `GET /ca.crt` (served with `Content-Type: application/x-x509-ca-cert` so iOS offers it as a profile). Keep 8080 for the CA download and as a fallback.
1.3 Renewal: `scripts/tls-renew.sh` regenerates the leaf from the CA and restarts `gymapp`; `gymapp-tls.timer` runs it yearly. The phone needs nothing — it trusts the CA, not the leaf.
1.4 Verify: `curl --cacert ~/gymapp/tls/ca.crt https://<server-ip>:8443/api/settings` returns JSON; `curl -sI http://<server-ip>:8080/ca.crt | grep -i content-type` shows the CA MIME type.

### Phase 2 — Make the PWA app-grade  [LINUX] — ✅ done 2026-08-23
2.1 `vite-plugin-pwa` (Workbox): precache the app shell; `NetworkFirst` for `/api/*`; `CacheFirst` for `/exercise-images/*`; offline fallback; `registerType: 'autoUpdate'`; move `manifest.webmanifest` into the plugin config (`id`, `scope`, `start_url`, icons). Add a small "Update ready — reload" toast.
2.2 Screen Wake Lock in the Player page: request on mount and on `visibilitychange` → visible; release on unmount. Silently skipped where unsupported.
2.3 A proper "Server unreachable — Retry" screen instead of a blank page (fetch error boundary at app level).
2.4 `index.html` served with `Cache-Control: no-cache` (so the SW always sees new builds). `git init` + `.gitignore` (`data/`, `tls/`, `web/node_modules/`, `web/dist/`), commit.
2.5 Build + restart: `cd ~/gymapp/web && npm run build && systemctl --user restart gymapp`.

### Phase 3 — Move it over  [IPHONE]  (~3 minutes) — ⬅ **you are here**
3.1 In Safari open **`http://<server-ip>:8080/ca.crt`** → "This website is trying to download a configuration profile" → **Allow** → Close.
3.2 Settings → **Profile Downloaded** (near the top) → **Install** → passcode → Install → Done.
3.3 Settings → General → About → **Certificate Trust Settings** → turn on **Gym Tracker Local CA** → Continue.
3.4 Safari → **`https://<server-ip>:8443`** → loads with no warning. Share → **Add to Home Screen** → name `Gym` → Add.
3.5 Delete the old http icon: long-press the old **Gym** → Remove → Delete Bookmark.
3.6 Open the new icon → full-screen app. Start a session → the screen no longer dims (wake lock).
3.7 Test: Airplane Mode → friendly "server unreachable" screen; Airplane off → Retry works. Force-quit → relaunch is instant (shell cached).

### Phase 4 — Day-2 operations
| Event | What to do |
|---|---|
| UI change | **[LINUX]** `cd ~/gymapp/web && npm run build && systemctl --user restart gymapp`. App updates on next launch (or shows the "Update ready" toast). |
| Server/API change | Same as today. |
| Certificate | Leaf auto-renews yearly via timer. CA expires **2036** → redo 3.1–3.3 once. |
| Server IP changes | `scripts/tls-renew.sh <new-ip>` → re-add the home-screen icon from the new URL. (DHCP reservation avoids this.) |
| New / wiped iPhone | Phase 3 again (~3 min). All data lives in `data/gym.db` on this box; nightly backups unchanged. |

### Phase 5 — Optional later (still no Mac)
- **Rest-timer push** with the phone locked: `web-push` (VAPID) on the server, subscribe from the Settings page (iOS 16.4+, home-screen app only, permission from a tap), server schedules a push at rest end. Works over our HTTPS; verify on your iOS version first.
- **Away from home**: Tailscale on this box + phone; `tailscale serve` even gives a real HTTPS cert. Not in scope for "home network".
- **Path 2 upgrade** any time: the CI-built thin shell loads `https://<server-ip>:8443`.

---

## 3. Path 2 runbook — Native app via GitHub Actions + TestFlight ($99/yr)

Legend: **[LINUX]** Claude · **[WEB]** you, in a browser (Apple Developer / App Store Connect / GitHub) · **[CI]** GitHub Actions does it · **[IPHONE]** you.

### Prerequisites
- [ ] Apple Developer Program enrollment (**$99/yr**, takes 24–48 h to activate) — developer.apple.com/programs.
- [ ] GitHub account. A private repo is fine: free plan = 2,000 min/month, macOS runners count 10× → ~200 macOS minutes; one build is ~10–15 min; monthly rebuild fits easily.
- [ ] TestFlight app on the iPhone (App Store, free).

### Phase A — Linux prep  [LINUX]
A.1 `git init` (as in Path 1), push to a private GitHub repo (`git remote add origin … && git push -u origin main`; I'll give you the exact line once the repo exists).
A.2 Capacitor in `web/`: `@capacitor/core @capacitor/cli @capacitor/ios` + `capacitor.config.ts` — **thin shell**: `server.url = https://<server-ip>:8443` (Path 1 done) or `http://…:8080` (+ ATS exception). `appId com.example.gym`, `appName Gym`.
A.3 CI files: `.github/workflows/ios-testflight.yml`, `ci/ExportOptions.plist` (method `app-store-connect`, manual signing, team ID, profile name), `ci/patch-plist.sh` (adds `NSLocalNetworkUsageDescription`, `ITSAppUsesNonExemptEncryption=false`, ATS block if http, portrait-only, and sets `CFBundleVersion` = GitHub run number).
A.4 App icon: 1024×1024 PNG **without alpha** (App Store Connect rejects alpha) at `web/assets/logo.png`; CI runs `npx capacitor-assets generate --ios`.
A.5 Generate the signing CSR here (no Mac needed):
```bash
mkdir -p ~/gymapp/ci/secrets && cd ~/gymapp/ci/secrets   # git-ignored
openssl req -new -newkey rsa:2048 -nodes -keyout dist.key -out dist.csr \
  -subj "/CN=Gym Tracker CI/emailAddress=you@example.com/C=US"
```

### Phase B — Apple portal  [WEB]
B.1 Enroll at developer.apple.com/programs; wait for the activation email.
B.2 **Certificates, Identifiers & Profiles → Identifiers → +** → App IDs → App → Description `Gym Tracker`, Bundle ID *Explicit* `com.example.gym`, no capabilities → Register.
B.3 **Certificates → +** → *Apple Distribution* → upload `dist.csr` (copy it off this box) → download `distribution.cer` → copy back to `~/gymapp/ci/secrets/`. **[LINUX]** Claude converts: `openssl x509 -inform DER -in distribution.cer -out distribution.pem && openssl pkcs12 -export -legacy -inkey dist.key -in distribution.pem -out dist.p12 -passout pass:<pw>` (`-legacy` so the macOS keychain accepts it).
B.4 **Profiles → +** → *App Store Connect* (Distribution) → App ID `com.example.gym` → select the certificate → name `Gym AppStore` → Generate → download `Gym_AppStore.mobileprovision` → copy to `ci/secrets/`.
B.5 **App Store Connect → My Apps → +** New App → iOS, Name `Gym Tracker`, Primary language, Bundle ID `com.example.gym`, SKU `gym-001`, Full access.
B.6 **Users and Access → Integrations → App Store Connect API → Team Keys → +** → Name `gh-actions`, Access *App Manager* → Generate → **download `AuthKey_<KEYID>.p8` now (one-time download)** → note **Key ID** and **Issuer ID**.
B.7 App Store Connect → Gym Tracker → **TestFlight → Internal Testing → +** → group `Me` → add yourself (account holder is already a user). Enable *Automatic distribution* so every processed build reaches the group.
B.8 Note your **Team ID** (Membership page, 10 characters).

### Phase C — GitHub  [WEB]
C.1 Repo → **Settings → Secrets and variables → Actions → New repository secret**, add: `IOS_P12_BASE64`, `IOS_P12_PASSWORD`, `IOS_PROFILE_BASE64`, `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_BASE64`, `APPLE_TEAM_ID`. **[LINUX]** Claude prints the base64 blobs (`base64 -w0 file`) for you to paste.
C.2 **Actions → iOS TestFlight → Run workflow**. Watch the log (~10–15 min). Workflow sketch (exact file written at execution):
```yaml
name: iOS TestFlight
on:
  workflow_dispatch: {}
  schedule: [{ cron: '0 14 1 * *' }]     # monthly rebuild → never hits the 90-day expiry
jobs:
  build:
    runs-on: macos-26                    # Xcode 26 for Capacitor 8 (fallback: macos-15 + Capacitor 7)
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 24 }
      - run: cd web && npm ci && npm run build && npx cap add ios && npx cap sync ios
      - run: ci/patch-plist.sh web/ios/App/App/Info.plist "${{ github.run_number }}"
      - run: cd web && npx capacitor-assets generate --ios
      - name: Import signing identity + profile      # temp keychain, p12, mobileprovision, ASC .p8
        run: ci/import-signing.sh
        env: { IOS_P12_BASE64: …, IOS_P12_PASSWORD: …, IOS_PROFILE_BASE64: … }
      - run: |
          cd web/ios/App && xcodebuild -project App.xcodeproj -scheme App -configuration Release \
            -archivePath "$PWD/build/App.xcarchive" archive \
            CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM="$APPLE_TEAM_ID" \
            PROVISIONING_PROFILE_SPECIFIER="Gym AppStore" CODE_SIGN_IDENTITY="Apple Distribution"
          xcodebuild -exportArchive -archivePath "$PWD/build/App.xcarchive" \
            -exportOptionsPlist "$GITHUB_WORKSPACE/ci/ExportOptions.plist" -exportPath "$PWD/build/out"
      - run: fastlane pilot upload --ipa web/ios/App/build/out/App.ipa --api_key_path ci/asc_key.json --skip_waiting_for_build_processing true
```

### Phase D — iPhone  [IPHONE]
D.1 Install **TestFlight** from the App Store, sign in with the same Apple ID.
D.2 Open the TestFlight invite (email/push) or just open TestFlight → **Gym Tracker → Install**.
D.3 Launch → allow **Local Network**. Thin shell → it loads your server; UI updates keep deploying from this box with no rebuild.
D.4 TestFlight → Gym Tracker → turn on **Automatic Updates** so the monthly rebuild installs itself.

### Day-2
| Event | What to do |
|---|---|
| UI/API change | Same as today on this box — nothing in CI. |
| 90-day build expiry | Handled by the monthly cron rebuild; also run the workflow by hand any time. |
| Certificate / profile (1 yr) | Calendar reminder: redo B.3 + B.4, update two secrets. Annual $99 renewal. |
| Capacitor/plugin change | Commit → run workflow → TestFlight update. |

---

## 4. Path 3 — Native, free, sideloaded (only if you reject both Path 1 and the $99)
1. Same CI, but unsigned: `xcodebuild … CODE_SIGNING_ALLOWED=NO` → zip `Payload/App.app` → `Gym.ipa` as a workflow artifact.
2. On a PC with USB access to the phone: **Windows** — Sideloadly (manual, 7-day) or **AltStore + AltServer** (auto-refresh over Wi-Fi while the PC runs AltServer; needs iTunes + iCloud installed from Apple, not the Store). **Linux desktop** — Sideloader (github.com/Dadoum/Sideloader) or AltServer-Linux; manual weekly.
3. Free Apple ID limits: 7-day expiry, max 3 sideloaded apps, 10 App IDs/week. iPhone: Developer Mode on, trust the developer profile under VPN & Device Management.
Tell me what PC you have if you want this path written out fully.

---

## 5. Troubleshooting

| Symptom | Cause → fix |
|---|---|
| Safari shows a certificate warning on `https://<server-ip>:8443` | Step 3.3 toggle not on; or the profile wasn't installed (3.2); or IP changed since the cert was issued (`scripts/tls-renew.sh <new-ip>`). |
| No "download a configuration profile" prompt at `/ca.crt` | Wrong MIME type (check 1.4); or you dismissed it — reload and tap Allow. |
| Screen still dims mid-session | Must be launched from the **home-screen icon** over **https**; iOS 16.4+ required. |
| Old icon opens the http site | Delete it (3.5) and re-add from the https URL. |
| UI stale after a deploy | Wait for the "Update ready" toast, or force-quit and reopen twice (SW installs, then activates). |
| "Server unreachable" at home | `systemctl --user status gymapp`; phone on the right Wi-Fi; `hostname -I` on the box. |
| TestFlight build never appears | Processing takes 5–15 min; check the App Store Connect email — common: icon has alpha, missing usage description, "Missing Compliance" (needs `ITSAppUsesNonExemptEncryption=false`). |
| CI: "No signing certificate / profile doesn't match" | p12 and profile from different certs; regenerate B.3→B.4 in that order; re-base64 both secrets. |
| CI: Xcode too old for Capacitor 8 | Use `runs-on: macos-26`, or pin `@capacitor/*@7` with `macos-15`. |
| CI: p12 import fails on the runner | Rebuild the p12 with `openssl pkcs12 -export -legacy`. |
