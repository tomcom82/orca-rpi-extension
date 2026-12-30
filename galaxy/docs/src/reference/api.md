# API

The galaxy server serves one origin: the API under `/api`, the website at `/`, and these docs at `/docs/`. Static files need no login. Every `/api` route checks its caller, in one of three ways.

| Caller | Auth | Routes |
| --- | --- | --- |
| RPI Runner | `Authorization: Bearer <API key>` and `X-Galaxy-Protocol: 1` on every request | [Runner endpoints](#runner-endpoints) |
| Browser, signing in | None. Writes must not be cross-site. | [Session endpoints](#session-endpoints) |
| Browser, signed in | The `galaxy_session` cookie. Writes must not be cross-site. | [Website endpoints](#website-endpoints) |

The wire types live in `plugin/src/galaxy-protocol.ts`, shared by RPI Runner, the server and the website.

## Responses and errors

Every error body is JSON: `{ "error": "<message>" }`.

| Status | Means |
| --- | --- |
| 400 | Bad id, name or body |
| 401 | Missing, unknown or revoked API key, or not signed in. RPI Runner reads 401 as a revoked key. |
| 403 | The task belongs to another owner (also for Start on the website), or a browser write came from another site (`Sec-Fetch-Site` not `same-origin` or `none`) |
| 404 | Unknown task, document, comment or start request. **Any unknown `/api` path also answers 404, never 401.** |
| 409 | The task is closed, or the action conflicts (a draft already sent, a start already waiting) |
| 413 | Body too large |
| 426 | `X-Galaxy-Protocol` is missing or not `1` |

## Names and limits

| Item | Rule |
| --- | --- |
| Task id | `^[A-Za-z0-9_-]{1,64}$`, made by RPI Runner |
| Document name | `^[A-Za-z0-9._-]+\.md$`: a top-level Markdown file, never a path |
| Phase id | `^[a-z0-9-]{1,40}$` |
| Result URL | `http` or `https` only |
| Runner bodies | Up to 2 MiB |
| Website bodies | Up to 64 KiB; sign-in up to 4 KiB |
| Comment text | 1 to 10,000 characters, trimmed |

## Runner endpoints

All need the API key and protocol header. A key writes only its owner's tasks, and only while they are open.

| Method and path | Body | Answer |
| --- | --- | --- |
| `GET /api/me` | | `{ owner }`: the key's name. The Galaxy tab shows "Connected as `<owner>`". |
| `PUT /api/tasks/:taskId` | `TaskState` JSON | The stored task. 201 when new, 200 when updated. The server stamps `id`, `owner`, `createdAt` and `closedAt`. |
| `PUT /api/tasks/:taskId/docs/:name` | The Markdown text | 204. 404 until the task exists. |
| `POST /api/tasks/:taskId/close` | | The closed task. Closing twice changes nothing. |
| `GET /api/inbox` | | `Review[]`: sent reviews of the owner's open tasks with a comment not yet delivered, oldest first |
| `POST /api/tasks/:taskId/comments/delivered` | `{ ids: string[] }` | `{ ids }`. Adds a `.delivered` marker per comment. |
| `POST /api/tasks/:taskId/comments/resolved` | `{ ids: string[] }` | `{ ids }`. Adds a `.resolved` marker per comment. |
| `GET /api/starts` | | `StartRequest[]`: waiting start requests of the owner's open tasks, oldest first |
| `POST /api/tasks/:taskId/starts/:startId/started` | | The start request. The first answer stands. |
| `POST /api/tasks/:taskId/starts/:startId/refused` | `{ reason }` (up to 500 characters) | The start request. The first answer stands. |

`TaskState`:

| Field | Type | Meaning |
| --- | --- | --- |
| `project` | string | Orca project name: the star when `remote` gives no name |
| `remote` | string or null, optional | The worktree's `origin` URL, without login. The server names the star `owner/repo` from it, such as `ritense/exchange` for `git@github.com:Ritense/exchange.git`, and stores only that name. |
| `worktree` | string | Orca workspace name: the planet's label |
| `branch` | string or null | Git branch |
| `taskDir` | string | Such as `.agents/artifacts/<task>` |
| `workflow` | string | Workflow id: `rpi`, `prd`, `oneshot` or `egm` |
| `phase` | string or null | The furthest done phase |
| `ready` | boolean | That phase waits for review |
| `working` | boolean, optional | An agent in the worktree is working |
| `workingOn` | string or null, optional | The phase that agent works on, when known |
| `result` | `{ kind: "pr" \| "doc", url }` or null | The pull request or design doc |
| `docs` | string[] | Document names sent for this task |

## Session endpoints

| Method and path | Body | Answer |
| --- | --- | --- |
| `POST /api/login` | `{ key }` | `{ name }` and the session cookie. 401 for an unknown or revoked key. |
| `POST /api/logout` | | 204 and the cookie removed |
| `GET /api/session` | | `{ name }`, or 401 when not signed in. The website asks this on start. |

## Website endpoints

All need a session. Anyone signed in may read and comment on any open task; only its owner may start its next phase.

| Method and path | Body | Answer |
| --- | --- | --- |
| `GET /api/galaxy` | | `Project[]`: open tasks grouped by project, each with its latest start request |
| `GET /api/tasks/:taskId/docs/:name` | | The Markdown text |
| `GET /api/tasks/:taskId/comments?doc=<name>` | | `Comment[]` with state, oldest first. `doc` is optional. |
| `POST /api/tasks/:taskId/comments` | `{ doc, paragraphLine, text }` | 201 and the draft. The author is the signed-in name. |
| `PATCH /api/tasks/:taskId/comments/:commentId` | `{ text }` | The draft with its new text. 409 once sent. |
| `DELETE /api/tasks/:taskId/comments/:commentId` | | 204. 409 once sent. |
| `POST /api/tasks/:taskId/reviews` | `{ doc }` | 201 and the `Review`: every draft of that document. 400 when there are none. |
| `POST /api/tasks/:taskId/starts` | `{ phase }` | 201 and the start request. 403 unless the signed-in name is the task's owner. 409 while another waits. |
| `GET /api/events` | | Server-Sent Events, below |

### Live events

`GET /api/events` is a Server-Sent Events stream. The event name is the `type`, and the data is the JSON. The stream checks the session again every 5 seconds and ends when it is no longer valid.

| Event | Data |
| --- | --- |
| `task.updated` | `{ type, task }`: the task with its latest start request |
| `task.closed` | `{ type, taskId, project, closedAt }` |
| `comments.changed` | `{ type, taskId, doc }`: reload that document's comments |
| `start.changed` | `{ type, taskId, start }` |

## Example

```sh
curl -s https://galaxy.example.com/api/me \
  -H 'Authorization: Bearer <API key>' \
  -H 'X-Galaxy-Protocol: 1'
# {"owner":"<name>"}
```
