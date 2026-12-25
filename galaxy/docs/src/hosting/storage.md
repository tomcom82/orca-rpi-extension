# Storage

S3 is the galaxy's only store: SeaweedFS in the [local demo](/hosting/local.html), Scaleway Object Storage when [hosted](/hosting/scaleway.html), or any S3-compatible service. The server keeps an index in memory and rebuilds it from the bucket at every start, so the bucket is the whole state. Back it up and you have backed up the galaxy.

## What the bucket holds

```text
<bucket>/
├── tasks/<taskId>/
│   ├── task.json                         owner, project, worktree, branch, taskDir, workflow,
│   │                                     phase, ready, working, workingOn, result, docs,
│   │                                     createdAt, closedAt
│   ├── docs/<name>.md                    the latest version from the worktree
│   ├── comments/<doc>/                   <doc> is the document name without .md
│   │   ├── <time>-<commentId>.json       a comment
│   │   ├── <time>-review-<reviewId>.json Send review: the ids of the comments it sent
│   │   ├── <time>-edit-<editId>.json     new text for a draft (the newest wins)
│   │   └── <commentId>.delivered | .resolved | .deleted
│   └── starts/
│       ├── <time>-<startId>.json         Start <phase> pressed on the website
│       └── <startId>.started | .refused  RPI Runner's answer; refused carries the reason
└── keys/
    ├── <keyId>.json                      name, SHA-256 of the key, createdAt
    └── <keyId>.revoked                   revocation marker
```

`<time>` is a sortable UTC time such as `2026-12-21T10-00-00-000Z`, so a listing returns comments, reviews and edits oldest first.

## Nothing is deleted

| Object | Written |
| --- | --- |
| `task.json`, `docs/<name>.md` | Overwritten with the latest version while the task is open |
| Comments, reviews, edits, markers, start requests and answers, keys | Added once, never changed |

- Deleting a draft adds a `.deleted` marker. The comment object stays.
- A comment's state comes from its markers: resolved, then delivered, then sent (in a review), then draft.
- Closing a task sets `closedAt` in `task.json`. From then on the server refuses every write to that task, and the website no longer shows it. Its files stay as an archive.
- The server's S3 key needs read and write, but no delete.

Added-once objects use a conditional PUT (`If-None-Match: *`). If your S3 ignores that header, set `S3_CONDITIONAL_WRITES=false`: the server then checks with HEAD before PUT, which is safe while one server writes to the bucket.

## Switch off

| To | Do |
| --- | --- |
| Stop one person sending | In Orca, switch off **Sync to galaxy server**. RPI Runner stops at once and sends nothing more. Their planets stay as they were. |
| Take one worktree off the galaxy | Switch off **Sync this workspace** in the panel's Galaxy tab. Its tasks close. |
| Lock one person out | Revoke their key ([Keys and sessions](/hosting/keys.html)). |
| Stop the local demo | `docker compose down`. The data stays in the `seaweedfs-data` volume. `docker compose down -v` removes it. |
| Stop a hosted galaxy | `ssh root@<instance-ip> 'cd /opt/galaxy && docker compose down'`. The data stays in the bucket. |
