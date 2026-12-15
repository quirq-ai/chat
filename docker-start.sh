#!/bin/sh
# The disk Launchpad mounts at $DATA_DIR may belong to root: give it to the app's user, then run as that user.
set -e
mkdir -p "$DATA_DIR"
if [ "$(id -u)" = "0" ]; then
  chown node:node "$DATA_DIR"
  exec setpriv --reuid=node --regid=node --init-groups node server.js
fi
exec node server.js
