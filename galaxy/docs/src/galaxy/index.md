# Finding your way

The galaxy is a website that shows the team's RPI work as a 3D galaxy. Each project is a star, and each task is a planet around it. RPI Runner in each person's Orca keeps it up to date ([Galaxy sync](/runner/galaxy-sync.html)).

## Sign in

Open the galaxy (for example `https://galaxy.artifact-foundry.nl/`) and paste your personal API key, the same `rpi_live_…` key you gave RPI Runner. Ask whoever runs the galaxy for one ([Keys and sessions](/hosting/keys.html)).

A session lasts 30 days from sign-in and is not renewed. **Sign out** (top right) ends it. If the key is revoked, the session ends within about 15 seconds and the login card comes back.

## Views

```mermaid
flowchart LR
    Galaxy["Galaxy<br/>stars = projects"] -->|click a star| System["System<br/>planets = tasks"]
    System -->|click a planet| Planet["Planet<br/>phase pie + documents"]
    Planet -->|click a document| Reader["Reader<br/>document + comments"]
```

| View | Shows | Side panel |
| --- | --- | --- |
| Galaxy | One star per project with at least one open task | Projects, with "n worktrees · n ready" |
| System | One star with its planets on three orbits | Tasks: owner, worktree, phase, age, state |
| Planet | The task's phases as a pie, with the galaxy blurred behind | Documents per phase, result link, **Review**, **Start** |
| Reader | One document, rendered | Its comments and **Send review** |

To go back one level, press **Esc**, use the **← back** button at the top of the side panel, or click a breadcrumb in the header.

## The header

| Item | What it does |
| --- | --- |
| **live** / **connecting…** / **offline, retrying** | The live update stream from the server. Changes appear without a reload while it says live. |
| Breadcrumbs | `galaxy › project › worktree · task › document`. Click a part to go there. |
| Legend | The planet colours: ready for review, agent working, in progress, done. See [Planets](/galaxy/planets.html). |
| **Everyone** menu | Shows everyone's planets, or one person's. The choice is kept in this browser. |
| **✈ Flyby** | Flies the camera past every visible star and lands in the last one's system, showing clean planets and stars. Press it again or Esc to stop. |
| **Docs** | Opens these docs. |
| Your name | The name of the key you signed in with. |
| **Sign out** | Ends the session. |

## Moving around

| Action | Effect |
| --- | --- |
| Mouse wheel, trackpad pinch, two-finger pinch | Zoom in or out. In the galaxy view it zooms toward the point under the pointer. In a system it zooms about the sun. |
| Double-click the scene | Resets the zoom. |
| Esc | Stops a flyby, otherwise goes back one level. In a comment box it cancels the comment instead. |
| R | Shows or hides the planets' status rings, the worker moons and the ready pulse round stars, in any view. A flyby hides them as it starts and puts them back as they were when it ends. |

## Links and reloads

The address bar follows the view, so a reload or a shared link opens the same place:

| View | Address |
| --- | --- |
| Galaxy | `#/` |
| System | `#/projects/<project>` |
| Planet | `#/tasks/<taskId>` |
| Reader | `#/tasks/<taskId>/docs/<document>?line=<n>` |

In the reader, `?line=` is the block at the top of the screen, so the link opens the document scrolled to the same place.

## Without WebGL

If the browser cannot start the 3D scene, the side panel, phase pie and reader still work.
