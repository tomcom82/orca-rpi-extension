# RPI Galaxy

A website that shows the team's RPI work as a 3D galaxy. Each project with active worktrees is a
star, each worktree with RPI documents is a planet, and a planet glows yellow when its document is
ready for review and breathes blue while an agent in its worktree is working. A reviewer signs in,
opens the document rendered, comments on paragraphs and presses **Send review**;
[RPI Runner](../plugin/README.md) hands the comments to a new iterate chat in that worktree, and the
revised document comes back with the comments resolved.

- `server/`: the API and keys CLI (Node, Hono, AWS S3 SDK); it serves the built website and docs.
- `web/`: the website (Vite, Three.js, Preact with signals).
- `docs/`: the documentation site (VitePress), served at `/docs`.
- The API contract is `../plugin/src/galaxy-protocol.ts`, shared with RPI Runner.

**Full docs: <https://galaxy.artifact-foundry.nl/docs/>**, including how to connect RPI Runner,
host a galaxy on Scaleway, manage keys and switch it off.

## Run the demo

You need Docker and Node 22.12 or later. From `galaxy/`, copy `.env.example` to `.env` and set your
own S3 key and secret and a `SESSION_SECRET` (`openssl rand -base64 32`). Then:

```sh
npm install
docker compose up -d                        # local S3 (:9000, console :9001) and the server (:8787)
npm run keys -- create --name <your-name>   # prints the API key once; copy it
```

Open <http://localhost:8787> and sign in with the key. Every port is published on `127.0.0.1` only;
keep it that way until TLS is in front of the server.

## Develop

```sh
docker compose up -d s3   # only S3
npm run dev               # server on :8787 (tsx watch), website on :5173 (Vite)
npm run docs              # docs dev server on :5174, reachable at :5173/docs/
npm test                  # server, website and docs tests (Vitest)
npm run typecheck
npm run build             # web/dist and docs/dist, which the server serves
```

The dev website proxies `/api` to the server and `/docs` to the docs dev server. The server reads
`S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `SESSION_SECRET`,
`SESSION_SECURE` and `PORT`; `npm run dev` and `npm run keys` load them from `.env`, and the
endpoint default reaches the local S3 above. Every website `/api` route needs a session; RPI
Runner's routes take its API key instead. Any S3 works; set `S3_CONDITIONAL_WRITES=false` if yours
ignores `If-None-Match`.
