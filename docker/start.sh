#!/bin/sh
# Start Justflows through the root server.js, the same entry point as every
# other install: it loads .env, answers /api/healthz while the app boots, and
# serves the install wizard before setup.
set -e
echo "[justflows] Starting on port ${PORT:-3000}…"
exec node server.js
