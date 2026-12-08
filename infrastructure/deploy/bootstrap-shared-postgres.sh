#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

if (( EUID != 0 )); then
  echo 'Run this one-time bootstrap as root on the EGI TV VPS.' >&2
  exit 77
fi

for command_name in openssl runuser psql createdb; do
  command -v "$command_name" >/dev/null || {
    echo "Required command is unavailable: $command_name" >&2
    exit 69
  }
done

exec 9>/run/lock/egi-tv-bootstrap.lock
flock -n 9 || {
  echo 'Another EGI TV runtime bootstrap is in progress.' >&2
  exit 75
}

id egi-tv-runner >/dev/null 2>&1 || {
  echo 'The egi-tv-runner account is missing.' >&2
  exit 78
}

site=/var/www/egi-tv
shared="$site/shared"
api_env="$shared/api.env"
temp_env="$shared/api.env.new"
infra_env="$shared/infra.env"
temp_infra_env="$shared/infra.env.new"

[[ -d "$site" && ! -L "$site" ]] || {
  echo 'The EGI TV deployment root is missing or is a symlink.' >&2
  exit 78
}
[[ ! -e "$api_env" && ! -e "$temp_env" && ! -e "$infra_env" && ! -e "$temp_infra_env" ]] || {
  echo 'A runtime configuration already exists; refusing to overwrite it.' >&2
  exit 78
}
mkdir -p "$shared"
[[ ! -L "$shared" ]] || {
  echo 'The EGI TV shared directory must not be a symlink.' >&2
  exit 78
}
chown egi-tv-runner:egi-tv-runner "$shared"
chmod 700 "$shared"

database_exists="$(runuser -u postgres -- psql -p 5432 -d postgres -v ON_ERROR_STOP=1 -Atc \
  "SELECT 1 FROM pg_database WHERE datname = 'egi_tv'")"
[[ "$database_exists" != 1 ]] || {
  echo 'Database egi_tv already exists; refusing to use or replace it.' >&2
  exit 78
}
role_exists="$(runuser -u postgres -- psql -p 5432 -d postgres -v ON_ERROR_STOP=1 -Atc \
  "SELECT 1 FROM pg_roles WHERE rolname = 'egi_tv'")"
[[ "$role_exists" != 1 ]] || {
  echo 'Role egi_tv already exists; refusing to change its credentials.' >&2
  exit 78
}

database_password="$(openssl rand -hex 32)"
session_secret="$(openssl rand -hex 32)"
redis_password="$(openssl rand -hex 32)"
worker_secret="$(openssl rand -hex 32)"
minio_password="$(openssl rand -hex 32)"

printf "CREATE ROLE egi_tv LOGIN PASSWORD '%s';\n" "$database_password" |
  runuser -u postgres -- psql -p 5432 -d postgres -v ON_ERROR_STOP=1 >/dev/null
if ! runuser -u postgres -- createdb -p 5432 -O egi_tv egi_tv; then
  runuser -u postgres -- psql -p 5432 -d postgres -v ON_ERROR_STOP=1 \
    -c 'DROP ROLE IF EXISTS egi_tv' >/dev/null || true
  echo 'Could not create the EGI TV database in the shared PostgreSQL 16 instance.' >&2
  exit 1
fi

cat > "$temp_env" <<EOF
NODE_ENV=production
APP_ENVIRONMENT=production
AUTH_STORE=postgres
SESSION_STORE=postgres
DATABASE_URL=postgresql://egi_tv:${database_password}@host.docker.internal:5432/egi_tv?schema=public
SESSION_SECRET=${session_secret}
REDIS_URL=redis://:${redis_password}@redis:6379
REDIS_PASSWORD=${redis_password}
INTERNAL_WORKER_SECRET=${worker_secret}
MINIO_ENDPOINT=http://minio:9000
MINIO_BUCKET=egi-tv-media
MINIO_ROOT_USER=egi-tv-admin
MINIO_ROOT_PASSWORD=${minio_password}
TV_UPDATE_ENABLED=false
TV_UPDATE_STORAGE_BUCKET=egi-tv-updates
TV_UPDATE_STORAGE_PREFIX=egi-tv
EOF
cat > "$temp_infra_env" <<EOF
REDIS_PASSWORD=${redis_password}
MINIO_ROOT_USER=egi-tv-admin
MINIO_ROOT_PASSWORD=${minio_password}
EOF
chown egi-tv-runner:egi-tv-runner "$temp_env"
chmod 600 "$temp_env"
chown egi-tv-runner:egi-tv-runner "$temp_infra_env"
chmod 600 "$temp_infra_env"
mv -f "$temp_env" "$api_env"
mv -f "$temp_infra_env" "$infra_env"
chown egi-tv-runner:egi-tv-runner "$shared"
chmod 700 "$shared"

echo 'Created a fresh egi_tv database and private EGI TV runtime configuration on shared PostgreSQL 16.'
