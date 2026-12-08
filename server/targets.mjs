// Server-side wrapper around the shared energy model.
//
// All of the actual maths lives in web/src/energy.mjs so the browser can run the
// identical code offline (see that file's header). Everything here is the part
// that needs a database: reading the settings row and finding the body weight
// that applied on a given date.

import { readProfile, computeTargets as computeCore } from '../web/src/energy.mjs';

export function getProfile(db, userId) {
  const rows = db.prepare('SELECT key, value FROM settings WHERE user_id = ?').all(userId);
  return readProfile(Object.fromEntries(rows.map((r) => [r.key, r.value])));
}

// Most recent logged weight on or before `dateStr`. A future date matches every
// row and so resolves to the latest weight on file — i.e. today's — which is
// what we want when projecting the plan forward. A date BEFORE the first
// weigh-in has nothing on or before it; the nearest known weight there is the
// earliest one, not the latest.
export function weightForDate(db, userId, dateStr, profile) {
  const row = db.prepare('SELECT weight_lbs FROM body_weight WHERE user_id = ? AND date <= ? ORDER BY date DESC LIMIT 1').get(userId, dateStr)
    ?? db.prepare('SELECT weight_lbs FROM body_weight WHERE user_id = ? ORDER BY date ASC LIMIT 1').get(userId);
  return row?.weight_lbs || profile.setting_weight_lbs || 0;
}

export function computeTargets(db, { userId, dateStr, runMiles = 0, isLiftDay = false, profile, week }) {
  const p = profile ?? getProfile(db, userId);
  return computeCore({
    profile: p,
    weightLbs: weightForDate(db, userId, dateStr, p),
    runMiles,
    isLiftDay,
    week,
  });
}
