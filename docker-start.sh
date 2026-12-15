#!/bin/sh
# The disk Launchpad mounts at $DATA_DIR may belong to root: give it to the app's user, then run as that user.
# SearXNG (the web_search tool's engine) runs next to the app on 127.0.0.1:8888, also as that user, and is
# started again if it stops. Set SEARXNG_URL to use another SearXNG instead.
set -e
mkdir -p "$DATA_DIR"
as_node=""
if [ "$(id -u)" = "0" ]; then
  chown node:node "$DATA_DIR"
  as_node="setpriv --reuid=node --regid=node --init-groups"
fi
if [ -z "${SEARXNG_URL:-}" ] && [ -x /opt/searxng/.venv/bin/granian ]; then
  (
    cd /opt/searxng
    export SEARXNG_SETTINGS_PATH=/opt/searxng/settings.yml PYTHONPATH=/opt/searxng
    SEARXNG_SECRET="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
    export SEARXNG_SECRET
    while true; do
      $as_node .venv/bin/granian --interface wsgi --host 127.0.0.1 --port 8888 --workers 1 --blocking-threads 4 \
        --log-level warning searx.webapp:app || true
      echo "searxng stopped; starting it again in 3 seconds" >&2
      sleep 3
    done
  ) &
fi
exec $as_node node server.js
