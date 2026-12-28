#!/bin/sh
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null || { echo "Install Node.js 22+ first: https://nodejs.org"; exit 1; }
[ -d node_modules/mineflayer ] || npm ci --omit=dev --no-fund --no-audit || exit 1
exec node app/main.js "$@"
