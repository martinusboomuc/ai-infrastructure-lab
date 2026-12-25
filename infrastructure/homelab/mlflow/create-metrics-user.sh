#!/bin/sh
# Creates the database user the postgres-exporter signs in with, or gives it a new password.
# Run it on docker-01, in this folder. The password goes from here to .env and to PostgreSQL, and is
# never printed.
set -eu
umask 077
cd "$(dirname "$0")"

# Inside the container, as the owner of the database. ${...} is expanded there, not here.
psql_in_container='psql -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'

password=$(openssl rand -hex 24)

# pg_read_all_stats shows sizes, counters and activity. It opens no table.
{
  printf "\\set password '%s'\n" "$password"
  cat <<'SQL'
-- A statement with an error is written to the server's log, and these carry the password.
SET log_min_error_statement = panic;
SELECT 'CREATE ROLE metrics LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'metrics') \gexec
ALTER ROLE metrics WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE CONNECTION LIMIT 5 PASSWORD :'password';
ALTER ROLE metrics SET default_transaction_read_only = on;
ALTER ROLE metrics SET statement_timeout = '5s';
GRANT pg_read_all_stats TO metrics;
SQL
} | docker compose exec -T postgres sh -c "$psql_in_container"

grep -v '^METRICS_PASSWORD=' .env > .env.new
printf 'METRICS_PASSWORD=%s\n' "$password" >> .env.new
mv .env.new .env
echo "The user metrics is ready. Its password is in .env."
