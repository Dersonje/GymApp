// The active profile, remembered per device.
//
// Everything except the exercise library is per-profile on the server, which
// picks the profile from the X-User-Id header. This module is the single place
// the client decides what that header says.
//
// It is deliberately synchronous and localStorage-backed: api.ts needs the value
// on every request, including the very first one before React has mounted.

import { localDate } from './dates';

const KEY = 'gym:profileId';

let cached: number | null = null;

export function getProfileId(): number {
  if (cached !== null) return cached;
  try {
    const v = Number(localStorage.getItem(KEY));
    cached = Number.isFinite(v) && v > 0 ? v : 0;
  } catch { cached = 0; }
  return cached;
}

/** 0 means "not chosen yet" — the server falls back to the first profile. */
export function setProfileId(id: number) {
  cached = id > 0 ? id : 0;
  try {
    if (cached) localStorage.setItem(KEY, String(cached));
    else localStorage.removeItem(KEY);
  } catch { /* private mode — the header just falls back for this session */ }
}

/** Prefix for cached responses, so switching profiles never shows stale data
 *  belonging to the other one. */
export const mirrorScope = () => `u${getProfileId()}:`;

/** Headers every live request carries: which profile it is for, and what day
 *  it is HERE. The server's clock is UTC, so "today" (day view, targets, the
 *  week) has to come from the device — X-Client-Date is the user's local day.
 *  Queued writes replay with their own headers (see offline.ts sync), never
 *  these, so a write is never re-dated by the day it happens to sync on. */
export function profileHeaders(): Record<string, string> {
  const id = getProfileId();
  return { ...(id ? { 'X-User-Id': String(id) } : {}), 'X-Client-Date': localDate() };
}
