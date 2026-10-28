#!/bin/sh
# Apply pending Prisma migrations, then start the server. If the migration
# fails the container exits non-zero instead of serving an empty schema.
set -eu

echo "[entrypoint] Applying database migrations..."
node /prisma-cli/node_modules/prisma/build/index.js migrate deploy --schema prisma/schema.prisma

echo "[entrypoint] Starting server..."
exec node server.js
