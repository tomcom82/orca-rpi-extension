# Keys and sessions

Each person gets one personal API key. RPI Runner sends it with every request, and the website swaps it for a session cookie at sign-in. The key's name is the person: it becomes the owner of the tasks they sync and the author of the comments they write.

## Create, list, revoke

Run from `galaxy/`. The command talks to the bucket directly, using the `S3_*` variables from `galaxy/.env` or the shell. For a hosted galaxy, load its settings first ([Host on Scaleway](/hosting/scaleway.html#make-keys)).

```sh
npm run keys -- create --name <name>
npm run keys -- list
npm run keys -- revoke <name|keyId>
```

| Command | Does |
| --- | --- |
| `create --name <name>` | Makes a key and prints it once: `Created key <keyId> for <name>. It is shown only this once:` followed by the key. Names use letters, digits, `.`, `_` and `-`, up to 64 characters. |
| `list` | One line per key: `<keyId>  <name>  <createdAt>  <state>`, where the state is `live` or `revoked`. |
| `revoke <name\|keyId>` | Revokes the key with that id, or **every** live key with that name. |

A new key works at once: the server re-reads the keys when it sees one it does not know (at most once a second). A revoked key stops working within 15 seconds, when the server reloads its key list.

Give the key to its owner over a private channel. It is not stored anywhere, so a lost key cannot be shown again: revoke it and create a new one.

## What a key looks like

| Part | Format |
| --- | --- |
| Key | `rpi_live_` followed by 24 random bytes in base64url |
| Key id | 6 random bytes in hex, used to list and revoke |
| Stored | `keys/<keyId>.json` with the name, the key's SHA-256 and the creation time. Never the key itself. |
| Revoked | A `keys/<keyId>.revoked` marker beside it. Nothing is deleted. |

Two keys with the same name are the same person to the galaxy: either can write that person's tasks.

## What a key may do

| Used by | Can |
| --- | --- |
| RPI Runner | Create and update tasks, send their documents and close them. Only tasks the key's owner created, and only while they are open. Read the owner's review inbox and start requests, and answer them. |
| The website, after sign-in | See every open task, read every document, comment on any task and send reviews; start the next phase of their own tasks. Edit or delete drafts that are not sent yet. |

See [API](/reference/api.html) for the endpoints.

## Website sessions

Sign-in (`POST /api/login` with the key) sets a signed cookie and stores nothing on the server.

| Property | Value |
| --- | --- |
| Cookie | `galaxy_session`, holding the key id, name and expiry, signed with `SESSION_SECRET` |
| Lifetime | 30 days from sign-in, not renewed |
| Flags | `HttpOnly`, `SameSite=Strict`, `Path=/`, and `Secure` when `SESSION_SECURE=1` |
| Ends when | It expires, you press **Sign out**, the key is revoked, or `SESSION_SECRET` changes |

An open page checks its session again every 5 seconds on the live update stream, so a revoked key also reaches a page that sits idle.

Writes from the browser are refused with 403 when the browser reports a cross-site request (`Sec-Fetch-Site`).
