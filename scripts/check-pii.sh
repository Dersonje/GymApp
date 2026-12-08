#!/usr/bin/env bash
# Scan the repo for personal information before it is committed or pushed.
#
#   scripts/check-pii.sh            files that are tracked or staged (what a commit would contain)
#   scripts/check-pii.sh --tree     every non-ignored file in the working tree
#   scripts/check-pii.sh --history  also every commit's patches + author/committer identities
#
# Generic checks: private-range IPv4 addresses, e-mail addresses, home-directory
# and session-scratch paths. Personal checks: one extended regex per line in
# ${GYM_PII_DENYLIST:-~/.config/gymapp/pii-denylist} (kept OUTSIDE the repo,
# because the list itself is personal: your name, domain, race names, ...).
# Known-safe matches are listed as regexes in .pii-allow at the repo root.
# Exit 1 when anything is found. Installed as a pre-commit hook by install.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
git rev-parse --show-toplevel >/dev/null || { echo "check-pii: not a git repo" >&2; exit 2; }

MODE="${1:-}"
DENY="${GYM_PII_DENYLIST:-$HOME/.config/gymapp/pii-denylist}"
ALLOW=".pii-allow"

GENERIC=(
  '\b(10\.[0-9]{1,3}|192\.168|172\.(1[6-9]|2[0-9]|3[01]))\.[0-9]{1,3}\.[0-9]{1,3}\b'
  '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}'
  '/home/[A-Za-z0-9._-]+'
  '/Users/[A-Za-z0-9._-]+'
  '/tmp/claude-[0-9]+'
)
PATTERNS=("${GENERIC[@]}")
if [ -f "$DENY" ]; then
  while IFS= read -r l; do [ -n "$l" ] && [ "${l:0:1}" != "#" ] && PATTERNS+=("$l"); done < "$DENY"
else
  echo "note: no personal denylist at $DENY (generic checks only)" >&2
fi
RE="$(IFS='|'; echo "${PATTERNS[*]}")"

allow_filter() {
  if [ -f "$ALLOW" ]; then grep -v -i -E -f <(grep -v '^#' "$ALLOW" | sed '/^$/d') || true; else cat; fi
}

case "$MODE" in
  --tree)    FILES=$(git ls-files --cached --others --exclude-standard) ;;
  *)         FILES=$(git ls-files --cached) ;;
esac

HITS=$(printf '%s\n' "$FILES" | while IFS= read -r f; do
  [ -f "$f" ] || continue
  [ "$f" = "$ALLOW" ] && continue   # the allow-list is patterns, not content
  grep -I -n -i -E -H -o ".{0,40}($RE).{0,20}" -- "$f" 2>/dev/null || true
done | allow_filter)

if [ "$MODE" = "--history" ] && git rev-parse HEAD >/dev/null 2>&1; then
  HIST=$(
    for c in $(git rev-list --all); do
      git grep -I -n -i -E -o ".{0,40}($RE).{0,20}" "$c" -- . ":(exclude)$ALLOW" 2>/dev/null | sed "s/^$c://; s/^/history@${c:0:8}:/" || true
    done | sed 's/^history@[0-9a-f]*://' | allow_filter | sed 's/^/history:/'
    git log --all --format='identity %h: %an <%ae> / %cn <%ce>' | grep -i -E "$RE" | allow_filter || true
  )
  HITS=$(printf '%s\n%s' "$HITS" "$HIST" | sed '/^$/d')
fi

if [ -n "$HITS" ]; then
  echo "possible personal information:"
  printf '%s\n' "$HITS" | head -100
  n=$(printf '%s\n' "$HITS" | wc -l)
  [ "$n" -gt 100 ] && echo "... and $((n - 100)) more"
  echo "fix it, or add a regex for a known-safe match to $ALLOW"
  exit 1
fi
echo "check-pii: clean (${#PATTERNS[@]} patterns)"
