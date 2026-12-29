# Auto-advance

Some phases produce a result that needs no sign-off. After such a phase, RPI Runner can start the next phase by itself, so research runs from the task description to the design discussion without a press.

## Which phases

| Workflow | Switches |
| --- | --- |
| RPI | Research questions → Research, Research → Design discussion |
| PRD-Oriented | Research questions → Research, Research → PRD |
| Oneshot, EGM | none |

The [workflow tables](/workflows/index.html) mark these phases with *Auto-advance: yes*. Every other phase ends with your sign-off and always waits for a press.

## Turning it on or off

The panel's **Auto-advance** tab has one switch per phase. Switches are **on by default** and saved per workspace. Turning a switch on while that phase is already running still lets it advance.

## When it advances

RPI Runner starts the next phase when all of these hold:

1. The phase is the one **RPI Runner started last** in this workspace. A phase you started in a chat of your own never auto-advances.
2. That phase may auto-advance and its switch is on.
3. Its document exists, so the phase counts as done.
4. The document is **finished**: the agent reported done after the document's last change, or the document has gone **30 seconds** unchanged.

A done event that reports a failed outcome does not count; RPI Runner then waits for the 30 seconds of quiet instead.

While a workspace waits, RPI Runner checks it every **5 seconds**, because a chat may never send a done event. Polling stops once nothing is left to wait for.

```text
agent done (success)  ─┐
every 5 s poll        ─┴→ last started phase may advance and its switch is on?
                          └→ its document exists?
                             └→ done event after the last edit, or 30 s unchanged?
                                └→ start the next phase, show a notification
```

When the next phase also auto-advances (Research questions → Research → Design discussion), RPI Runner waits again after starting it.

## What you see

An Orca notification from **RPI Runner**: *Started Research*, or the error when the start failed, for example *A phase is already starting in this workspace.* The panel and status bar update as with any start.

## Outline phases back to back

By default, Implement does one outline phase at a time and stops for your manual checks before the next. With **Implement all outline phases back to back** on, the Implement prompt asks the `rpi` skill to run every phase in one go:

```text
off: /rpi implement .agents/artifacts/feature-retries
on:  /rpi implement .agents/artifacts/feature-retries; run all phases back to back, leaving manual checks for the final review
```

The agent still runs each phase's automated checks before going on. Manual checks stay unticked in the outline until you confirm them at the end.

The switch is off by default, saved per workspace, and only shown for workflows with a structure outline (RPI, PRD-Oriented). It changes the prompt, so it takes effect the next time Implement starts. It does not change a chat that is already running.
