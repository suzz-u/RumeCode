#!/bin/sh
set -eu

DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

if [ -x "$DIR/node/bin/node" ]; then
  NODE="$DIR/node/bin/node"
else
  NODE="${NODE:-node}"
fi

if ! command -v "$NODE" >/dev/null 2>&1; then
  echo "Node.js 22.12 or newer is required. Install Node.js or use a portable release with a bundled runtime." >&2
  exit 1
fi

exec "$NODE" "$DIR/start.mjs" "$@"
