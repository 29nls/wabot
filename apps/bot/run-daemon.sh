export WABOT_API_URL=https://wabot-control-plane.maceng.workers.dev
export WABOT_API_KEY=$(tr -d '\r\n' < /home/flowpa/wabot/.bot-api-key)
export WABOT_BOT_ID=bot_1
export WABOT_AUTH_DIR=/home/flowpa/wabot/apps/bot/.auth
export WABOT_HEARTBEAT_MS=30000
export HOME=/home/flowpa
[ -n "$TMPDIR" ] && export TMPDIR=/tmp
export TEMP=/tmp TMP=/tmp
