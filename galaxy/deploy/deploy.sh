#!/usr/bin/env bash
# Builds the server image on this machine for linux/amd64, ships it to the Instance over ssh, and
# restarts the galaxy there. Run from anywhere:
#
#   galaxy/deploy/deploy.sh [root@151.115.73.93]
#
# Needs deploy/.env (copy settings.example). The Instance needs setup-instance.sh run once.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
host="${1:-${GALAXY_SSH:-root@151.115.73.93}}"
remote=/opt/galaxy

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

echo "==> building galaxy-server for linux/amd64"
# The context is the repository root: the server imports plugin/src/galaxy-protocol.ts.
docker build --platform linux/amd64 -f "$repo/galaxy/server/Dockerfile" -t galaxy-server:latest "$repo"

echo "==> shipping the image to $host"
docker save galaxy-server:latest | gzip | ssh "$host" 'gunzip | docker load'

echo "==> copying compose file, Caddyfile and .env"
ssh "$host" "mkdir -p $remote"
scp -q "$here/docker-compose.yml" "$here/Caddyfile" "$host:$remote/"
scp -q "$here/.env" "$host:$remote/.env"
ssh "$host" "chmod 600 $remote/.env"

echo "==> starting"
ssh "$host" "cd $remote && docker compose up -d --remove-orphans && docker image prune -f >/dev/null && docker compose ps"

galaxy_host="$(grep -E '^GALAXY_HOST=' "$here/.env" | cut -d= -f2-)"
echo "==> done: https://$galaxy_host"
