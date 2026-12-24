# RPI Galaxy

A website that shows the team's RPI work as a 3D galaxy. Each project with active worktrees is a
star, each worktree with RPI documents is a planet, and a planet glows yellow when its document is
ready for review and breathes blue while an agent in its worktree is working. A reviewer signs in,
opens the document rendered, comments on paragraphs and presses **Send review**; RPI Runner hands
the comments to a new iterate chat in that worktree, and the revised document comes back with the
comments resolved.

```text
RPI Runner (each Orca) ── API key ──────▶ galaxy server ──▶ S3 (SeaweedFS on this machine)
browser ── session cookie (from key) ──▶   ├── website + API on :8787
                                           └── checks keys, never deletes
```

- `server/`: the API and keys CLI (Node, Hono, AWS S3 SDK); it serves the built website.
- `web/`: the website (Vite, Three.js, Preact with signals).
- The API contract is `../plugin/src/galaxy-protocol.ts`, shared with RPI Runner.

## Run the demo

You need Docker and Node 22.12 or later. From `galaxy/`:

```sh
npm install
cp .env.example .env                        # then set your own S3 key and secret in .env,
                                            # and SESSION_SECRET (openssl rand -base64 32)
docker compose up -d                        # local S3 (:9000, console :9001) and the server (:8787)
npm run keys -- create --name <your-name>   # prints the API key once; copy it
```

`SESSION_SECRET` signs the website's session cookie; the server refuses to start without it.
Changing it signs everyone out.

The local S3 is [SeaweedFS](https://github.com/seaweedfs/seaweedfs) in its all-in-one `mini` mode,
because MinIO no longer publishes Docker images. Its admin UI, which can browse the bucket, is at
<http://localhost:9001> (no login). The S3 credentials are the pair in `.env`; there is no default.
SeaweedFS creates the `rpi-artifacts` bucket on start, and so does the server.

Every port is published on `127.0.0.1` only. The website asks for a login, but the server speaks
plain HTTP, so the key and the session cookie would cross the network readable; and a sent review
starts an agent chat in your worktree. Keep port 8787 on `127.0.0.1` until TLS (a reverse proxy) is
in front of it, then set `SESSION_SECURE=1` in `.env` so the cookie travels over HTTPS only.

Then in Orca:

1. Settings → Plugins → RPI Runner: switch on **Sync to galaxy server** and set **Galaxy server
   URL** to `http://localhost:8787`.
2. Open the RPI Runner panel's **Galaxy** tab, paste the key and press **Connect**. It shows
   "Connected as <your-name>".
3. Open <http://localhost:8787> and sign in with the same key. The header shows your name and
   **Sign out**. Every worktree with a task directory appears within 15 s.

A session lasts 30 days from sign-in. Revoking the key ends it within 15 s, and the website shows
the login card again.

To try the review loop without clicking, send a review from the command line. The task id is in
the S3 console (`tasks/<id>/`) or in `GET /api/galaxy`:

```sh
npm run demo-review -- <taskId> [doc] --key <your API key> [--url http://localhost:8787]
```

It signs in with the key (or `GALAXY_KEY` from the environment), comments on the document's title
and first paragraph and sends the review, as the website does. Without `doc` it takes the task's
newest numbered document.

**✈ Flyby** (top right) starts beside an orb ship that mirrors the galaxy in its hull: the camera
sweeps round it, the rings of its port come on, and it launches through the orb's heart. It then
flies one orbit past every star in first person, at one constant speed. At the last star the orb
comes back into the picture: the camera, which rode at its nose, peels off and pans round it, the
orb jumps away in a streak of light, and the camera lands in that star's system. Press the button
again or Escape to stop.

What is brighter than white glows: the galaxy's core, the suns and their flares, a supernova, the
orb's rings. The scene is drawn into a buffer that holds more than white, then bloomed, and its
brightest parts roll off towards white instead of clipping (`web/src/scene/post.ts`). A GPU
without such buffers shows the scene as before, without the glow.

Each planet belongs to the person whose key synced it: planet labels and the side panel's
worktrees show the owner, and the **Everyone** menu (top right) shows one person's planets only. Each comment
shows its author, the key name of whoever was signed in, and when it was written. Comments written
before the login keep the author "lead".

A planet's side panel also has **Start <next phase>**: RPI Runner in that worktree starts the phase
within about 10 s, as its own Start button would, or the panel says why it did not.

Other key commands: `npm run keys -- list` and `npm run keys -- revoke <name|keyId>`. A revoked
key stops working within 15 s.

## Host on Scaleway

One small Instance runs the server behind [Caddy](https://caddyserver.com), which gets the HTTPS
certificate; the data lives in Scaleway Object Storage. The files are in `deploy/`.

```text
browser, RPI Runner ── https ──▶ Caddy :443 ──▶ server :8787 ──▶ Object Storage (pl-waw)
                                 └── Instance "galaxy", pl-waw-2 ──┘
```

| Part | Value |
| --- | --- |
| Instance | `galaxy`, STARDUST1-S (x86_64, 1 GB), Ubuntu 24.04, pl-waw-2, 151.115.73.93 |
| Security group | inbound 22, 80, 443 and ICMP; everything else dropped |
| DNS | `galaxy.artifact-foundry.nl` A → 151.115.73.93 |
| Bucket | `artifact-foundry-galaxy`, pl-waw |
| S3 key | IAM application `galaxy-server`: objects read/write, no delete. Expires around 2027-12-24: rotate it before then |

Once, from `galaxy/deploy/`:

```sh
cp settings.example .env      # S3 key pair, and a new SESSION_SECRET (openssl rand -base64 32)
./setup-instance.sh           # Docker and 1 GB swap on the Instance
```

Each deploy, from anywhere:

```sh
galaxy/deploy/deploy.sh       # build for linux/amd64 here, ship over ssh, docker compose up -d
```

The image is built on the Mac, not on the 1 GB Instance. `deploy.sh` also uploads `deploy/.env`, so
change settings there and deploy again. Caddy keeps its certificates in the `caddy-data` volume.

Keys live in the bucket, so make them from the Mac with the Scaleway settings, for example
`set -a; source deploy/.env; set +a; npm run keys -- create --name <name>`. RPI Runner and the
website then use `https://galaxy.artifact-foundry.nl`.

## Develop

```sh
docker compose up -d s3   # only S3
npm run dev               # server on :8787 (tsx watch), website on :5173 (Vite)
npm test                  # server and website tests (Vitest)
npm run typecheck
npm run build             # web/dist, which the server serves
```

The dev website proxies `/api` to the server. The server reads `S3_ENDPOINT`, `S3_BUCKET`,
`S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `SESSION_SECRET`, `SESSION_SECURE` and `PORT`;
`npm run dev` and `npm run keys` load them from `.env`, and the endpoint default reaches the local
S3 above. Every website `/api` route needs a session; RPI Runner's routes take its API key instead.
Any S3 works; set `S3_CONDITIONAL_WRITES=false` if yours ignores `If-None-Match`.

## What S3 holds

```text
rpi-artifacts/
├── tasks/<taskId>/
│   ├── task.json                       owner, project, worktree, phase, ready, result, createdAt, closedAt
│   ├── docs/<name>.md                  the latest version from the worktree
│   └── comments/<doc>/
│       ├── <time>-<commentId>.json     a paragraph comment
│       ├── <time>-review-<id>.json     Send review
│       ├── <time>-edit-<id>.json       new text for a comment not yet sent
│       └── <commentId>.delivered | .resolved | .deleted
│   └── starts/
│       ├── <time>-<id>.json            Start <phase> pressed on the website
│       └── <id>.started | .refused     RPI Runner's answer (refused carries the reason)
└── keys/<keyId>.json                   name and SHA-256 of the key; revoked → keys/<keyId>.revoked
```

Nothing is ever deleted. Documents and `task.json` of an open task are overwritten with the latest
version; comments, markers and keys are only added. Removing a worktree sets `closedAt`, after which
the server refuses any write to that task. Closed tasks stay in the bucket as an archive; the website
shows open tasks only.

## Switch off

- In Orca, switch off **Sync to galaxy server**: RPI Runner stops at once and sends nothing more.
- Stop the server and the local S3 with `docker compose down`. The data stays in the `seaweedfs-data` volume;
  `docker compose down -v` removes it.
