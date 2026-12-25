#!/usr/bin/env bash
# Builds the server image on this machine for linux/amd64, pushes it to the Scaleway Container
# Registry, and has the Instance pull it and restart the galaxy. Run from anywhere:
#
#   galaxy/deploy/deploy.sh [root@151.115.73.93]
#
# Only changed image layers travel: after the first deploy, a code change pushes and pulls a few MB
# instead of the whole image over ssh. Each image is tagged with its commit (for a rollback) and
# `latest`, which docker-compose.yml runs.
#
# Needs deploy/.env (copy settings.example), the scw CLI logged in to the artifact-foundry project
# (it logs Docker in to push), and setup-instance.sh run once on the Instance. The Instance pulls
# with the galaxy-server key from .env, which has read-only access to the registry.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
host="${1:-${GALAXY_SSH:-root@151.115.73.93}}"
remote=/opt/galaxy
registry="${GALAXY_REGISTRY:-rg.pl-waw.scw.cloud/artifact-foundry}"
registry_host="${registry%%/*}"
image="$registry/galaxy-server"

if [[ ! -f "$here/.env" ]]; then
  echo "deploy: create $here/.env from settings.example first" >&2
  exit 1
fi
for name in S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY SESSION_SECRET GALAXY_HOST; do
  if ! grep -Eq "^${name}=.+" "$here/.env"; then
    echo "deploy: set $name in $here/.env" >&2
    exit 1
  fi
done
if ! command -v scw >/dev/null; then
  echo "deploy: needs the scw CLI (brew install scw, then scw init) to log Docker in to $registry_host" >&2
  exit 1
fi

# The commit, marked when there are changes not committed yet.
tag="$(git -C "$repo" rev-parse --short HEAD)"
if [[ -n "$(git -C "$repo" status --porcelain --untracked-files=no)" ]]; then tag="$tag-dirty"; fi

echo "==> building $image:$tag for linux/amd64"
# The context is the repository root: the server imports plugin/src/galaxy-protocol.ts.
docker build --platform linux/amd64 -f "$repo/galaxy/server/Dockerfile" -t "$image:$tag" -t "$image:latest" "$repo"

echo "==> pushing to $registry (only the layers it lacks)"
scw_region="${registry_host#rg.}"
scw_region="${scw_region%.scw.cloud}"
scw registry login region="$scw_region" >/dev/null
docker push "$image:$tag"
docker push "$image:latest"

echo "==> copying compose file, Caddyfile and .env to $host"
ssh "$host" "mkdir -p $remote"
scp -q "$here/docker-compose.yml" "$here/Caddyfile" "$host:$remote/"
scp -q "$here/.env" "$host:$remote/.env"
ssh "$host" "chmod 600 $remote/.env"

echo "==> logging the Instance in to the registry (galaxy-server key, read-only)"
# The secret goes from .env straight into docker login's stdin on the Instance.
grep -E '^S3_SECRET_ACCESS_KEY=' "$here/.env" | cut -d= -f2- | ssh "$host" "docker login $registry_host -u nologin --password-stdin >/dev/null"

echo "==> pulling and starting"
ssh "$host" "cd $remote && docker compose pull server && docker compose up -d --remove-orphans && docker image prune -f >/dev/null && docker compose ps"

galaxy_host="$(grep -E '^GALAXY_HOST=' "$here/.env" | cut -d= -f2-)"
echo "==> done: https://$galaxy_host ($tag)"
