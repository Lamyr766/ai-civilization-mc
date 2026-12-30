#!/bin/sh
cd "$(dirname "$0")" || exit 1
v=$(node -v 2>/dev/null | sed 's/^v//;s/\..*//')
[ "${v:-0}" -ge 22 ] || { echo "Install Node.js 22+ first: https://nodejs.org"; exit 1; }
# The list is copied once everything is in place, so a half-finished download or an update is noticed.
cmp -s package-lock.json node_modules/.installed || { npm ci --omit=dev --no-fund --no-audit && cp package-lock.json node_modules/.installed; } || { echo "Could not download packages. Check your internet connection and try again."; exit 1; }
exec node app/main.js "$@"
