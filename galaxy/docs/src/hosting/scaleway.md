# Host on Scaleway

One small Scaleway Instance runs the galaxy server behind [Caddy](https://caddyserver.com), which gets the HTTPS certificate. The data lives in Scaleway Object Storage. The files are in `galaxy/deploy/`. The team galaxy at `https://galaxy.artifact-foundry.nl` runs this way.

```text
browser, RPI Runner ── https ──▶ Caddy :443 ──▶ server :8787 ──▶ Object Storage
                                 └──────── one Instance ───────┘
```

## What you need

| Part | Setup |
| --- | --- |
| Instance | Ubuntu 24.04. STARDUST1-S (x86_64, 1 GB) is enough. |
| Security group | Inbound 22, 80, 443 and ICMP. Drop everything else. Port 80 must be open for Caddy's certificate challenge. |
| DNS | An A record for your host name pointing at the Instance's public IP. |
| Bucket | An Object Storage bucket in the same region as the Instance. |
| S3 key | An IAM application with object read and write, and no delete. The galaxy never deletes. Give it `ContainerRegistryReadOnly` too, so the Instance can pull the image with the same key. Note when the key expires and rotate it before then. |
| Container Registry | A private namespace in the Instance's region, such as `rg.pl-waw.scw.cloud/artifact-foundry`. Pulls within a region are free; private storage costs about €0.027 per GB a month. |
| Your machine | Docker that can build `linux/amd64` images, the `scw` CLI logged in to the project (it logs Docker in to push), and SSH access as root to the Instance. The image is built here, not on the 1 GB Instance. |

## Files in `galaxy/deploy/`

| File | Role |
| --- | --- |
| `settings.example` | Template for `deploy/.env`. |
| `setup-instance.sh` | One-time setup: Docker, the Compose plugin and 1 GB swap on the Instance. |
| `deploy.sh` | Builds the image for `linux/amd64`, pushes it to the registry and has the Instance pull it and restart the galaxy. |
| `docker-compose.yml` | The `server` (no published port) and `caddy` (80, 443, 443/udp) services. |
| `Caddyfile` | HTTPS for `GALAXY_HOST`, a reverse proxy to `server:8787`, and security headers. |

## Settings: `deploy/.env`

```sh
cd galaxy/deploy
cp settings.example .env
```

| Variable | Value |
| --- | --- |
| `GALAXY_HOST` | Your public host name, such as `galaxy.example.com`. Caddy gets the certificate for it. |
| `S3_ENDPOINT` | Your region's endpoint, such as `https://s3.<region>.scw.cloud`. |
| `S3_REGION` | Your region, such as `pl-waw`. |
| `S3_BUCKET` | Your bucket name. |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | The IAM application's key pair. |
| `S3_CONDITIONAL_WRITES` | `false`. The server checks with HEAD before each write instead of relying on `If-None-Match`, which is safe with one server. |
| `SESSION_SECRET` | A new value from `openssl rand -base64 32`. Do not reuse your local one. |

`deploy.sh` refuses to run until `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `SESSION_SECRET` and `GALAXY_HOST` are set. `.env` is git-ignored. Never commit it.

The Compose file also sets `PORT=8787` and `SESSION_SECURE=1`, so the session cookie is sent over HTTPS only. See [Local demo](/hosting/local.html#server-environment) for every server variable.

## Set up the Instance once

```sh
./setup-instance.sh root@<instance-ip>
```

It installs Docker and the Compose plugin from Ubuntu's packages, adds 1 GB of swap and creates `/opt/galaxy`.

## Deploy

From anywhere in the repository:

```sh
galaxy/deploy/deploy.sh root@<instance-ip>
```

You can also set `GALAXY_SSH=root@<instance-ip>` instead of passing the host, and `GALAXY_REGISTRY` for another registry than `rg.pl-waw.scw.cloud/artifact-foundry`. The script:

1. checks `deploy/.env`,
2. builds `<registry>/galaxy-server` for `linux/amd64` on your machine (website, docs and server), tagged with the commit (`-dirty` with uncommitted changes) and `latest`,
3. logs Docker in with `scw registry login` and pushes both tags; only layers the registry lacks are sent,
4. copies `docker-compose.yml`, `Caddyfile` and `.env` to `/opt/galaxy` (`.env` with mode 600),
5. logs the Instance in to the registry with the key from `.env` (`S3_SECRET_ACCESS_KEY`, read-only there),
6. runs `docker compose pull server` and `docker compose up -d --remove-orphans`, and prunes old images,
7. prints `https://<GALAXY_HOST>` and the tag.

The first deploy sends the whole image once, about 70 MB. After that a code change moves a few MB, so a deploy takes a minute or two. To roll back, point the `server` image in `docker-compose.yml` on the Instance at an older commit's tag and run `docker compose up -d`.

To change a setting, edit `deploy/.env` and deploy again.

Caddy keeps its certificates in the `caddy-data` volume, so redeploys do not ask Let's Encrypt again.

## Make keys

Keys live in the bucket, so create them from your machine with the production settings loaded. Run this from `galaxy/`:

```sh
set -a; source deploy/.env; set +a
npm run keys -- create --name <name>
```

Variables already in the shell win over `galaxy/.env`, so this talks to the production bucket. See [Keys and sessions](/hosting/keys.html).

Then point RPI Runner and the browser at `https://<GALAXY_HOST>`.

## Check it

| Check | Expect |
| --- | --- |
| `https://<GALAXY_HOST>/` | The login card |
| `https://<GALAXY_HOST>/docs/` | These docs |
| `ssh root@<instance-ip> 'cd /opt/galaxy && docker compose ps'` | `server` and `caddy` up |
| `ssh root@<instance-ip> 'cd /opt/galaxy && docker compose logs server'` | `galaxy: listening on http://localhost:8787 · bucket …` |
