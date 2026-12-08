#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

required=(GITHUB_REPOSITORY GITHUB_SHA GITHUB_TOKEN RELEASE_SHA RELEASE_TAG PR_CREATED_AT API_IMAGE_DIGEST STAFF_WEB_IMAGE_DIGEST GUEST_WEB_IMAGE_DIGEST)
for name in "${required[@]}"; do
  [[ -n "${!name:-}" ]] || { echo "Required deployment value is missing: $name" >&2; exit 78; }
done

[[ "$RELEASE_SHA" =~ ^[a-f0-9]{40}$ && "$GITHUB_SHA" == "$RELEASE_SHA" ]] || exit 64
[[ "$RELEASE_TAG" == "sha-$RELEASE_SHA" ]] || exit 64
[[ "$PR_CREATED_AT" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T ]] || exit 64
for digest in "$API_IMAGE_DIGEST" "$STAFF_WEB_IMAGE_DIGEST" "$GUEST_WEB_IMAGE_DIGEST"; do
  [[ "$digest" =~ ^sha256:[a-f0-9]{64}$ ]] || exit 64
done
if [[ -n "${APP_URL:-}" && ! "$APP_URL" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?/?$ ]]; then
  echo 'APP_URL must be an HTTPS origin without a path, query, or credentials.' >&2
  exit 64
fi
script_started_epoch="$(date +%s)"
pr_created_epoch="$(date -d "$PR_CREATED_AT" +%s)"
e2e_target_seconds=300
e2e_hard_ceiling_seconds=420
e2e_commit_reserve_seconds=5

assert_end_to_end_ceiling() {
  local elapsed reserve_seconds projected_elapsed action
  reserve_seconds="${1:-0}"
  elapsed=$(( $(date +%s) - pr_created_epoch ))
  projected_elapsed=$((elapsed + reserve_seconds))
  if (( projected_elapsed >= e2e_hard_ceiling_seconds )); then
    action='No production changes were started.'
    if [[ "${deploy_started:-false}" == true ]]; then
      action='The active release will be restored by the rollback handler.'
    fi
    echo "PR-to-production elapsed time is ${elapsed}s with ${reserve_seconds}s reserved; the seven-minute hard ceiling would be exceeded. $action" >&2
    {
      echo '## EGI TV production deployment rejected'
      echo
      echo "- PR creation to hard-ceiling check: ${elapsed}s (plus ${reserve_seconds}s reserved)"
      echo '- Seven-minute hard ceiling: exceeded; the release was not accepted'
    } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
    exit 75
  fi
}

site=/var/www/egi-tv
shared="$site/shared"
releases="$site/releases"
api_env="$shared/api.env"
infra_env="$shared/infra.env"
compose_env="$shared/compose.env"
active_file="$site/active-release"
lock_file="$site/deploy.lock"
[[ "${GITHUB_REPOSITORY,,}" =~ ^[a-z0-9_.-]+/[a-z0-9_.-]+$ ]] || exit 64
registry_prefix="ghcr.io/${GITHUB_REPOSITORY,,}"
api_repository="$registry_prefix-api"
staff_repository="$registry_prefix-staff-web"
guest_repository="$registry_prefix-guest-web"
api_image="$api_repository:$RELEASE_TAG"
staff_image="$staff_repository:$RELEASE_TAG"
guest_image="$guest_repository:$RELEASE_TAG"

[[ ! -L "$site" ]] || { echo 'The EGI TV deployment root must not be a symlink.' >&2; exit 78; }
mkdir -p "$site"
[[ ! -L "$shared" && ! -L "$releases" ]] || {
  echo 'EGI TV shared and release directories must not be symlinks.' >&2
  exit 78
}
mkdir -p "$shared" "$releases"
chmod 700 "$site" "$shared" "$releases"
if [[ ! -e "$compose_env" ]]; then
  install -m 600 infrastructure/deploy/compose.env.example "$compose_env"
fi
[[ -f "$api_env" && ! -L "$api_env" ]] || {
  echo 'Production API configuration is missing at /var/www/egi-tv/shared/api.env.' >&2
  exit 78
}
[[ -f "$infra_env" && ! -L "$infra_env" ]] || {
  echo 'Private infrastructure configuration is missing at /var/www/egi-tv/shared/infra.env.' >&2
  exit 78
}
[[ -f "$compose_env" && ! -L "$compose_env" ]] || exit 78
if grep -Ev '^(API_HOST_PORT|STAFF_WEB_HOST_PORT|GUEST_WEB_HOST_PORT)=[0-9]+$' "$compose_env" | grep -q .; then
  echo 'compose.env may contain only the three documented loopback port settings.' >&2
  exit 78
fi
mode="$(stat -c '%a' "$api_env")"
(( (8#$mode & 077) == 0 )) || {
  echo 'Production API configuration must be readable only by its owner (mode 0600 or 0400).' >&2
  exit 78
}
infra_mode="$(stat -c '%a' "$infra_env")"
(( (8#$infra_mode & 077) == 0 )) || {
  echo 'Infrastructure configuration must be readable only by its owner (mode 0600 or 0400).' >&2
  exit 78
}

for name in NODE_ENV APP_ENVIRONMENT AUTH_STORE SESSION_STORE DATABASE_URL SESSION_SECRET REDIS_URL REDIS_PASSWORD INTERNAL_WORKER_SECRET MINIO_ENDPOINT MINIO_BUCKET MINIO_ROOT_USER MINIO_ROOT_PASSWORD; do
  if ! grep -qE "^${name}=.+$" "$api_env"; then
    echo "Production API configuration is missing a non-empty $name entry." >&2
    exit 78
  fi
done
for name in REDIS_PASSWORD MINIO_ROOT_USER MINIO_ROOT_PASSWORD; do
  if ! grep -qE "^${name}=.+$" "$infra_env"; then
    echo "Private infrastructure configuration is missing a non-empty $name entry." >&2
    exit 78
  fi
done

read_port() {
  local name="$1" value
  local -a matches=()
  mapfile -t matches < <(sed -n "s/^${name}=//p" "$compose_env")
  (( ${#matches[@]} == 1 )) || { echo "compose.env must contain exactly one $name entry." >&2; exit 78; }
  value="${matches[0]}"
  [[ "$value" =~ ^[1-9][0-9]{3,4}$ ]] && (( value <= 65535 )) || {
    echo "compose.env has an invalid $name port." >&2
    exit 78
  }
  printf '%s' "$value"
}

api_port="$(read_port API_HOST_PORT)"
staff_port="$(read_port STAFF_WEB_HOST_PORT)"
guest_port="$(read_port GUEST_WEB_HOST_PORT)"
[[ "$api_port" != "$staff_port" && "$api_port" != "$guest_port" && "$staff_port" != "$guest_port" ]] || {
  echo 'Production host ports must be unique.' >&2
  exit 78
}

exec 8>"$lock_file"
flock -n 8 || { echo 'Another EGI TV production deployment holds the lock.' >&2; exit 75; }

scratch="$(mktemp -d "${RUNNER_TEMP:-/tmp}/egi-tv-deploy.XXXXXX")"
docker_config="$scratch/docker"
mkdir -m 700 "$docker_config"
previous_sha=''
previous_dir=''
deploy_started=false
committed=false
current_dir="$releases/$RELEASE_SHA"
images_env="$current_dir/images.env"

rollback() {
  local status=$?
  trap - EXIT ERR INT TERM
  if [[ "$deploy_started" == true && "$committed" != true ]]; then
    if [[ -n "$previous_sha" && -f "$previous_dir/images.env" && -f "$previous_dir/compose.production.yml" ]]; then
      echo 'Production smoke check failed; restoring the previous release.' >&2
      docker compose --project-name egi-tv-production \
        --env-file "$previous_dir/images.env" \
        --env-file "$compose_env" \
        --file "$previous_dir/compose.production.yml" \
        up --detach --wait --wait-timeout 120 || echo 'Automatic rollback did not complete; inspect the EGI TV containers.' >&2
    else
      echo 'First production release failed; stopping only the EGI TV production Compose project.' >&2
      docker compose --project-name egi-tv-production \
        --env-file "$images_env" \
        --env-file "$compose_env" \
        --file "$current_dir/compose.production.yml" \
        down --remove-orphans || echo 'The failed EGI TV Compose project could not be stopped automatically.' >&2
    fi
  fi
  if [[ -n "${DOCKER_CONFIG:-}" && -d "$DOCKER_CONFIG" ]]; then
    docker logout ghcr.io >/dev/null 2>&1 || true
  fi
  rm -rf -- "$scratch"
  exit "$status"
}
trap rollback EXIT ERR INT TERM
trap 'exit 130' INT
trap 'exit 143' TERM

node --input-type=module <<'NODE'
const repository = process.env.GITHUB_REPOSITORY;
const commit = process.env.RELEASE_SHA;
const api = process.env.GITHUB_API_URL ?? 'https://api.github.com';
const response = await fetch(`${api}/repos/${repository}/git/ref/heads/main`, {
  headers: {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
    'X-GitHub-Api-Version': '2022-11-28',
  },
  signal: AbortSignal.timeout(10_000),
});
if (!response.ok) throw new Error(`Cannot verify the current main release ref (HTTP ${response.status}).`);
const body = await response.json();
if (body?.object?.sha !== commit) throw new Error('A newer main commit exists; this deployment is skipped.');
NODE

mkdir -p "$current_dir"
chmod 700 "$current_dir"
cp infrastructure/deploy/compose.production.yml "$current_dir/compose.production.yml"
chmod 600 "$current_dir/compose.production.yml"
cat > "$images_env" <<EOF
API_IMAGE=$api_image
STAFF_WEB_IMAGE=$staff_image
GUEST_WEB_IMAGE=$guest_image
RELEASE_SHA=$RELEASE_SHA
EGI_TV_API_ENV_FILE=$api_env
EGI_TV_INFRA_ENV_FILE=$infra_env
EOF
chmod 600 "$images_env"

if [[ -f "$active_file" ]]; then
  previous_sha="$(tr -d '\r\n' < "$active_file")"
  [[ "$previous_sha" =~ ^[a-f0-9]{40}$ ]] || {
    echo 'The active production release marker is invalid.' >&2
    exit 78
  }
  previous_dir="$releases/$previous_sha"
  [[ -f "$previous_dir/images.env" && -f "$previous_dir/compose.production.yml" ]] || {
    echo 'The previous release is missing its rollback files; deployment stopped.' >&2
    exit 78
  }
fi

export DOCKER_CONFIG="$docker_config"
printf '%s' "$GITHUB_TOKEN" | docker login ghcr.io --username "${GITHUB_ACTOR:-github-actions}" --password-stdin >/dev/null
docker pull "$api_image"
docker pull "$staff_image"
docker pull "$guest_image"

verify_image() {
  local image="$1" repository="$2" expected_digest="$3" actual_digests revision
  actual_digests="$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$image")"
  grep -Fxq "$repository@$expected_digest" <<< "$actual_digests" || {
    echo "Pulled image digest did not match the workflow output: $repository" >&2
    exit 65
  }
  revision="$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")"
  [[ "$revision" == "$RELEASE_SHA" ]] || {
    echo "Image revision label did not match the release commit: $repository" >&2
    exit 65
  }
}
verify_image "$api_image" "$api_repository" "$API_IMAGE_DIGEST"
verify_image "$staff_image" "$staff_repository" "$STAFF_WEB_IMAGE_DIGEST"
verify_image "$guest_image" "$guest_repository" "$GUEST_WEB_IMAGE_DIGEST"
docker logout ghcr.io >/dev/null
rm -rf -- "$docker_config"
unset DOCKER_CONFIG

node --input-type=module <<'NODE'
const repository = process.env.GITHUB_REPOSITORY;
const commit = process.env.RELEASE_SHA;
const api = process.env.GITHUB_API_URL ?? 'https://api.github.com';
const response = await fetch(`${api}/repos/${repository}/git/ref/heads/main`, {
  headers: {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
    'X-GitHub-Api-Version': '2022-11-28',
  },
  signal: AbortSignal.timeout(10_000),
});
if (!response.ok) throw new Error(`Cannot recheck the current main release ref (HTTP ${response.status}).`);
const body = await response.json();
if (body?.object?.sha !== commit) throw new Error('A newer main commit exists; this deployment is skipped.');
NODE

compose() {
  docker compose --project-name egi-tv-production \
    --env-file "$images_env" \
    --env-file "$compose_env" \
    --file "$current_dir/compose.production.yml" "$@"
}

compose config --quiet
if [[ -n "$previous_sha" ]]; then
  echo "previous_release=$previous_sha" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
fi
assert_end_to_end_ceiling
deploy_started=true
compose up --detach --wait --wait-timeout 120

verify_args=(
  --api-url "http://127.0.0.1:$api_port"
  --staff-url "http://127.0.0.1:$staff_port"
  --guest-url "http://127.0.0.1:$guest_port"
  --release-id "$RELEASE_SHA"
)
if [[ -n "${APP_URL:-}" ]]; then
  verify_args+=(--public-staff-url "$APP_URL")
fi
node tools/verify-production-runtime.mjs "${verify_args[@]}"

node --input-type=module <<'NODE'
const repository = process.env.GITHUB_REPOSITORY;
const commit = process.env.RELEASE_SHA;
const api = process.env.GITHUB_API_URL ?? 'https://api.github.com';
const response = await fetch(`${api}/repos/${repository}/git/ref/heads/main`, {
  headers: {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
    'X-GitHub-Api-Version': '2022-11-28',
  },
  signal: AbortSignal.timeout(10_000),
});
if (!response.ok) throw new Error(`Cannot verify main after the smoke check (HTTP ${response.status}).`);
const body = await response.json();
if (body?.object?.sha !== commit) throw new Error('A newer main commit arrived during deployment; restoring the previous release.');
NODE

assert_end_to_end_ceiling "$e2e_commit_reserve_seconds"
if [[ -n "$previous_sha" ]]; then
  printf '%s\n' "$previous_sha" > "$site/previous-release.new"
  mv -f "$site/previous-release.new" "$site/previous-release"
fi
printf '%s\n' "$RELEASE_SHA" > "$site/active-release.new"
mv -f "$site/active-release.new" "$active_file"
committed=true
deploy_started=false

finished_at="$(date +%s)"
pr_to_production_seconds=$((finished_at - pr_created_epoch))
job_seconds=$((finished_at - script_started_epoch))
{
  echo '## EGI TV production deployment'
  echo
  echo "- Commit: \`$RELEASE_SHA\`"
  echo "- PR: ${PR_URL:-not available}"
  echo "- Production path: \`/var/www/egi-tv\`"
  echo "- Production services: API, Staff Web, Guest Web, Redis, MinIO"
  echo "- Deployment job elapsed: ${job_seconds}s"
  echo "- PR creation to healthy production: ${pr_to_production_seconds}s"
  if (( pr_to_production_seconds <= e2e_target_seconds )); then
    echo '- Five-minute end-to-end target: met'
  elif (( pr_to_production_seconds < e2e_hard_ceiling_seconds )); then
    echo '- Five-minute end-to-end target: exceeded; seven-minute hard ceiling: met'
  else
    echo '- Seven-minute end-to-end hard ceiling: exceeded; investigate pipeline elapsed time above'
  fi
  if [[ -n "$previous_sha" ]]; then echo "- Previous release retained for rollback: \`$previous_sha\`"; fi
} >> "${GITHUB_STEP_SUMMARY:-/dev/null}"

echo "Production release $RELEASE_SHA is healthy. PR-to-production elapsed: ${pr_to_production_seconds}s."
