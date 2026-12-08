// Which profile a seed/maintenance script should write to.
//
// Everything except the exercise library is per-profile, so these scripts need
// an owner. Pass `--profile <name>` to target one; with no flag they use the
// first profile, which on a single-profile install is the only one there is.
export function targetUser(db) {
  const i = process.argv.indexOf('--profile');
  const name = i > -1 ? process.argv[i + 1] : null;
  const row = name
    ? db.prepare('SELECT * FROM users WHERE lower(name) = lower(?)').get(name)
    : db.prepare('SELECT * FROM users ORDER BY id LIMIT 1').get();
  if (!row) throw new Error(name ? `no profile named "${name}"` : 'no profiles exist');
  return row;
}
