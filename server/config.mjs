// Runtime configuration, from environment variables only.
//
// Nothing here reads a config file on its own: systemd passes the install's
// settings file in through EnvironmentFile=, and bin/gym does the same for
// maintenance scripts. Tests and ad-hoc runs therefore get the defaults below
// (data and certificates inside the checkout) and can never pick up a live
// install's data directory by accident.
//
//   GYM_DATA_DIR      gym.db, backups/, exercise-images/, library-src/  (default <repo>/data)
//   GYM_TLS_DIR       ca.crt/ca.key + server.crt/server.key            (default <repo>/tls)
//   PORT              plain HTTP port                                   (default 8080)
//   HTTPS_PORT        HTTPS port, used when a certificate exists         (default 8443)
//   BIND_HOST         address both servers listen on                    (default 0.0.0.0)
//   GYM_PROFILE_NAME  name of the profile a brand-new database gets      (default "Me")
//   TLS_CERT / TLS_KEY / TLS_CA  override single certificate files
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = (k) => (process.env[k] ?? '').trim() || undefined;

export const DATA_DIR = resolve(env('GYM_DATA_DIR') ?? join(ROOT, 'data'));
export const TLS_DIR = resolve(env('GYM_TLS_DIR') ?? join(ROOT, 'tls'));
export const PORT = Number(env('PORT') ?? 8080);
export const HTTPS_PORT = Number(env('HTTPS_PORT') ?? 8443);
export const BIND_HOST = env('BIND_HOST') ?? '0.0.0.0';
export const PROFILE_NAME = env('GYM_PROFILE_NAME') ?? 'Me';
export const TLS_CERT = env('TLS_CERT') ?? join(TLS_DIR, 'server.crt');
export const TLS_KEY = env('TLS_KEY') ?? join(TLS_DIR, 'server.key');
export const TLS_CA = env('TLS_CA') ?? join(TLS_DIR, 'ca.crt');
