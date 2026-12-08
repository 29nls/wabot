#!/bin/sh
# Path diturunkan dari lokasi script ini (apps/bot/start.sh), bukan absolut,
# agar clone di direktori/home lain tetap bisa jalan.
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1
BOT_DIR=$SCRIPT_DIR
ROOT_DIR=$(dirname -- "$(dirname -- "$BOT_DIR")")
cd "$BOT_DIR" || exit 1

export WABOT_API_URL=https://wabot-control-plane.maceng.workers.dev
export WABOT_API_KEY="$(tr -d '\r\n' < "$ROOT_DIR/.bot-api-key")"
export WABOT_BOT_ID=bot_1
export WABOT_AUTH_DIR="$BOT_DIR/.auth"
export WABOT_HEARTBEAT_MS=30000
export HOME=$(dirname -- "$ROOT_DIR")
export TMPDIR=/tmp TEMP=/tmp TMP=/tmp

exec "$ROOT_DIR/node_modules/.bin/tsx" src/index.ts
