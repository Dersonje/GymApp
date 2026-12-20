#!/usr/bin/env bash
# Runs before every `git push` (installed as a git hook by install.sh): scans the
# whole history for personal information, then runs the tests. Either one failing
# stops the push. The tests use throwaway databases, never an install's data.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
scripts/check-pii.sh --history
[ -d server/node_modules ] && [ -d web/node_modules ] \
  || { echo "pre-push: run 'npm ci' in server/ and web/ first, so the tests can run" >&2; exit 1; }
bin/gym test
