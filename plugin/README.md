# RPI Runner

Start the next phase of a [HumanLayer skills workflow](https://docs.humanlayer.com/guide/skills-workflows)
in a new agent chat with one press. Phases run with the `rpi` skill; the PR step runs `describe-pr`.
RPI Runner can also send each worktree's task documents to a [galaxy server](../galaxy/README.md),
where a reviewer reads and comments on them.

| Workflow | Phases |
| --- | --- |
| RPI | research questions → research → design discussion → structure outline → implement → PR |
| PRD-Oriented | research questions → research → PRD → TDD → structure outline → implement → PR |
| Oneshot | implement (from the task) → PR |
| EGM | brainstorm → draft design → Goldfish review → implement (the design's plan) → PR |

**Full docs: <https://galaxy.artifact-foundry.nl/docs/>**

## Requirements

Orca 1.4.259 or later. The phases run the `rpi` and `describe-pr` skills from
[tomcom82/skills](https://github.com/tomcom82/skills):

```sh
npx skills add tomcom82/skills
```

The EGM workflow also needs the `egm` plugin in Claude Code:

```sh
claude plugin marketplace add google/elephant-goldfish-model
claude plugin install egm@egm
```

## Install

The plugin lives in `plugin/`, which Orca cannot install straight from a Git URL, so clone the
repository and install the folder:

```sh
git clone --branch main --depth 1 https://github.com/tomcom82/orca-rpi-extension
orca plugin install ./orca-rpi-extension/plugin
```

Orca lists what the plugin may access and asks you to approve it before anything is installed.

## Develop

```sh
orca plugin test .            # src/*.test.ts(x) in Node
orca plugin check .           # renders the panel with the worker per src/panel.check.ts
npx -p typescript tsc -p .    # type-check (src/node.d.ts covers the Node APIs used)
orca plugin dev watch .       # load into Orca; needs --approve <fingerprint> the first time
```
