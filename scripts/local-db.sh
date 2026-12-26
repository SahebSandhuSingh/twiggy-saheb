#!/usr/bin/env bash
# Local development only. Never start, alter or stop the system PostgreSQL cluster.
set -eu
cd "$(dirname "$0")/.."
umask 077
base="$PWD/.local"
cluster="$base/postgres"
port=55432
if [ "${1:-}" = stop ]; then
  exec pg_ctl -D "$cluster" -m fast stop
fi
mkdir -p "$base"
if [ ! -f "$cluster/PG_VERSION" ]; then
  if [ -f .env ]; then
    echo "Existing .env found. Use its database or move it before local setup." >&2
    exit 1
  fi
  openssl rand -hex 24 > "$base/db-password"
  initdb -U twiggy -D "$cluster" --locale=C -E UTF8 --auth=scram-sha-256 --pwfile="$base/db-password"
fi
export PGPASSWORD="$(cat "$base/db-password")"
if ! pg_ctl -D "$cluster" status >/dev/null; then
  pg_ctl -D "$cluster" -l "$base/postgres.log" -o "-p $port -k '$base' -h 127.0.0.1" -w start
fi
export PGHOST=127.0.0.1 PGPORT="$port" PGUSER=twiggy
for database in twiggy twiggy_test; do
  if ! psql -d postgres -Atc "SELECT datname FROM pg_database" | grep -qx "$database"; then
    createdb "$database"
  fi
done
if [ ! -f .env ]; then
  cat > .env <<ENV
DATABASE_URL=postgresql://twiggy:$PGPASSWORD@127.0.0.1:$port/twiggy
TEST_DATABASE_URL=postgresql://twiggy:$PGPASSWORD@127.0.0.1:$port/twiggy_test
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
BETTER_AUTH_URL=http://localhost:3000
ENV
fi
echo "Local PostgreSQL ready on 127.0.0.1:$port."
