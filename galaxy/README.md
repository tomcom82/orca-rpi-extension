# RPI Galaxy

A website that shows the team's RPI work as a 3D galaxy. Each project with active worktrees is a
star, each worktree with RPI documents is a planet, and a planet glows yellow when its document is
ready for review and breathes blue while an agent in its worktree is working. The lead opens the document rendered, comments on paragraphs and presses **Send
review**; RPI Runner hands the comments to a new iterate chat in that worktree, and the revised
document comes back with the comments resolved.

```text
RPI Runner (each Orca) ── API key ──▶ galaxy server ──▶ S3 (SeaweedFS on this machine)
lead's browser ─────────────────────▶   ├── website + API on :8787
                                        └── checks keys, never deletes
```

- `server/`: the API and keys CLI (Node, Hono, AWS S3 SDK); it serves the built website.
- `web/`: the website (Vite, Three.js, Preact with signals).
- The API contract is `../plugin/src/galaxy-protocol.ts`, shared with RPI Runner.

## Run the demo

You need Docker and Node 22.12 or later. From `galaxy/`:

```sh
npm install
cp .env.example .env                        # then set your own S3 key and secret in .env
docker compose up -d                        # local S3 (:9000, console :9001) and the server (:8787)
npm run keys -- create --name <your-name>   # prints the API key once; copy it
```

The local S3 is [SeaweedFS](https://github.com/seaweedfs/seaweedfs) in its all-in-one `mini` mode,
because MinIO no longer publishes Docker images. Its admin UI, which can browse the bucket, is at
<http://localhost:9001> (no login). The S3 credentials are the pair in `.env`; there is no default.
SeaweedFS creates the `rpi-artifacts` bucket on start, and so does the server.

Every port is published on `127.0.0.1` only. The website has no login, and a sent review starts an
agent chat in your worktree, so do not publish port 8787 to the network without putting a login in
front of it.

Then in Orca:

1. Settings → Plugins → RPI Runner: switch on **Sync to galaxy server** and set **Galaxy server
   URL** to `http://localhost:8787`.
2. Open the RPI Runner panel's **Galaxy** tab, paste the key and press **Connect**. It shows
   "Connected as <your-name>".
3. Open <http://localhost:8787>. Every worktree with a task directory appears within 15 s.

To try the review loop without clicking, send a review from the command line. The task id is in
the S3 console (`tasks/<id>/`) or in `GET /api/galaxy`:

```sh
npm run demo-review -- <taskId> [doc] [--url http://localhost:8787]
```

It comments on the document's title and first paragraph and sends the review, as the website
does.

**✈ Flyby** (top right) starts in a carrier's hangar: you board a shuttle, the bay doors open, and
it launches. It then flies past every star in first person at one constant speed, in the side
panel's order, and lands in the last one's system. Press it again or Escape to stop.

A planet's side panel also has **Start <next phase>**: RPI Runner in that worktree starts the phase
within about 10 s, as its own Start button would, or the panel says why it did not. Without `doc` it takes the task's newest numbered document.

Other key commands: `npm run keys -- list` and `npm run keys -- revoke <name|keyId>`. A revoked
key stops working within 15 s.

Credits: the Space Shuttle orbiter in the flyby is from [NASA 3D Resources](https://github.com/nasa/NASA-3D-Resources)
(`Space Shuttle (D)`, with the NASA insignia painted out). Its compressed geometry is read with
Google's Draco decoder, as shipped with three.js. This project is not affiliated with or endorsed
by NASA.

## Develop

```sh
docker compose up -d s3   # only S3
npm run dev               # server on :8787 (tsx watch), website on :5173 (Vite)
npm test                  # server and website tests (Vitest)
npm run typecheck
npm run build             # web/dist, which the server serves
```

The dev website proxies `/api` to the server. The server reads `S3_ENDPOINT`, `S3_BUCKET`,
`S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and `PORT`; `npm run dev` and `npm run keys` load them
from `.env`, and the endpoint default reaches the local S3 above.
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
