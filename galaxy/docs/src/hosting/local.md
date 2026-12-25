# Local demo

Run the galaxy on your own machine with Docker: a local S3 store (SeaweedFS) and the galaxy server, both on `127.0.0.1`.

```text
RPI Runner (Orca) ── API key ─────────────▶ galaxy server :8787 ──▶ S3 (SeaweedFS) :9000
browser ── session cookie (from the key) ─▶   website, docs and API
```

## Requirements

- Docker with Compose
- Node 22.12 or later
- A clone of the repository

## Start it

From `galaxy/`:

```sh
npm install
cp .env.example .env
```

Edit `.env` and set:

| Variable | Value |
| --- | --- |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Any pair you choose. SeaweedFS takes them as its admin identity, and the server and keys command use the same pair. There is no default. |
| `SESSION_SECRET` | A new random value, for example from `openssl rand -base64 32`. It signs the session cookie. The server does not start without it, and changing it signs everyone out. |

Then:

```sh
docker compose up -d                        # S3 on :9000 (admin UI :9001) and the server on :8787
npm run keys -- create --name <your-name>   # prints the API key once; copy it
```

The `docker compose` build also builds the website and these docs into the server image.

| Address | What |
| --- | --- |
| `http://localhost:8787` | The galaxy |
| `http://localhost:8787/docs/` | These docs |
| `http://localhost:9001` | SeaweedFS admin UI, with an object browser. No login. |

## Connect Orca

1. In Orca, open **Settings → Plugins → RPI Runner** and switch on **Sync to galaxy server**.
2. Open the RPI Runner panel's **Galaxy** tab. Enter `http://localhost:8787` as **Server URL**, paste the key into **API key** and press **Connect**. It shows "Connected as `<your-name>`".
3. Open `http://localhost:8787` and sign in with the same key.

Every local worktree with task documents appears within about 15 seconds. See [Galaxy sync](/runner/galaxy-sync.html) for what is sent.

## Try a review from the command line

```sh
npm run demo-review -- <taskId> [doc] --key <your-api-key> [--url http://localhost:8787]
```

It signs in with the key (or `GALAXY_KEY` from the environment), comments on the document's title and first paragraph, and sends the review, as the website would. Without `doc` it takes the task's newest numbered document. The task id is in the S3 admin UI (`tasks/<id>/`) or in `GET /api/galaxy`.

## Keep it local

Every port is published on `127.0.0.1` only. The server speaks plain HTTP, so a key or session cookie sent over the network could be read, and a sent review starts an agent chat in someone's worktree. Keep port 8787 local until TLS (a reverse proxy) is in front of it. Then set `SESSION_SECURE=1` in `.env`, so the cookie is sent over HTTPS only. [Host on Scaleway](/hosting/scaleway.html) shows a complete setup with Caddy.

## Server environment

The server reads these variables. `npm run dev` and `npm run keys` load them from `galaxy/.env`. In Docker, `docker-compose.yml` passes them.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SESSION_SECRET` | none, required | Signs the session cookie. |
| `SESSION_SECURE` | off | `1`: the cookie is marked `Secure` (HTTPS only). Set it behind TLS. |
| `PORT` | `8787` | HTTP port. |
| `S3_ENDPOINT` | `http://localhost:9000` | S3 endpoint. Set it to an empty string for AWS. |
| `S3_BUCKET` | `rpi-artifacts` | Bucket. The server and the keys command create it when it is missing. |
| `S3_REGION` | `us-east-1` | Region. |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | none | S3 credentials. Without them the AWS SDK's own credential chain runs. |
| `S3_FORCE_PATH_STYLE` | on | `false` for virtual-host style URLs. |
| `S3_CONDITIONAL_WRITES` | on | `false` if your S3 ignores `If-None-Match` on PUT. The server then checks with HEAD before PUT, which is safe with one server. |
| `WEB_ROOT` | `galaxy/web/dist` | The built website. |
| `DOCS_ROOT` | `galaxy/docs/dist` | The built docs, served at `/docs/` when the directory exists. |

At start the server waits up to 30 seconds for S3, so it can start alongside the S3 container.

## Develop

```sh
docker compose up -d s3   # only S3
npm run dev               # server on :8787 (tsx watch), website on :5173 (Vite)
npm run docs              # these docs on :5174; :5173/docs/ reaches them
npm test                  # Vitest
npm run typecheck
npm run build             # web/dist and docs/dist
```

The dev website proxies `/api` to the server on :8787.

## Stop

```sh
docker compose down       # data stays in the seaweedfs-data volume
docker compose down -v    # also removes the data
```

To stop sending from Orca, switch off **Sync to galaxy server**. RPI Runner stops at once.
