#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 Instance: Docker with the compose plugin, from Ubuntu's own
# packages, plus 1 GB of swap because STARDUST1-S has 1 GB of memory.
#
#   ./setup-instance.sh [root@151.115.73.93]
set -euo pipefail

host="${1:-${GALAXY_SSH:-root@151.115.73.93}}"

ssh "$host" bash -s <<'REMOTE'
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q docker.io docker-compose-v2
systemctl enable --now docker

if ! swapon --show | grep -q /swapfile; then
  fallocate -l 1G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

mkdir -p /opt/galaxy
docker --version
docker compose version
REMOTE
