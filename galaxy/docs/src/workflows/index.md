<script setup>
import { data as workflows } from './workflows.data.ts'
</script>

# Workflows

A workflow is a list of phases. RPI Runner starts one phase at a time: each phase is an agent chat with a prompt for the `rpi` skill (or, for EGM, the `egm` skills). A phase counts as done when its document appears in the task directory, and the next phase is the one after the furthest done phase, so skipping ahead never sends you back.

## When to choose which

| Choose | When | You sign off on |
| --- | --- | --- |
| [RPI](#rpi) | Most changes. You want the code researched, one design to agree on, and a phased plan before any code is written. | Design discussion, structure outline |
| [PRD-Oriented](#prd) | Bigger features where *what* to build needs its own agreement before *how*, for example with a product owner. | PRD, TDD, structure outline |
| [Oneshot](#oneshot) | Small, clear changes: a bug fix, a rename, a config change. No documents, straight to code. | The pull request |
| [EGM](#egm) | Designs worth a second opinion: the agent writes a design doc and fresh agents review it before anything is built. Claude Code only. | Every phase |

Not sure? Start with RPI. You can switch workflow on the panel's Workspace tab at any time. Documents of phases both workflows share still count, so RPI Runner picks up at the right phase: switching from RPI to PRD-Oriented after Research offers PRD next.

## The phase tables

The tables below are built from `plugin/src/workflows.ts`, the same definitions RPI Runner uses, so they always match the plugin.

- **Done when** is what RPI Runner looks for in the task directory. `NN-` is any number of `digits-` prefixes, such as `03-` or `2026-11-14-`, and the name is matched case-insensitively.
- **Auto-advance** marks a phase whose result needs no sign-off. With its auto-advance switch on, RPI Runner starts the next phase by itself once that document is finished. Every other phase waits for you.

<div v-for="w in workflows" :key="w.id">
<h2 :id="w.id" tabindex="-1">{{ w.name }}</h2>
<p>{{ w.description }}</p>
<p>Runs on: {{ w.agents }}.<span v-if="w.needsTaskDir"> Needs a task directory before the first phase starts, so "New task" creates one.</span></p>
<table>
<thead><tr><th>Phase</th><th>Done when</th><th>Auto-advance</th></tr></thead>
<tbody>
<tr v-for="p in w.phases" :key="p.id"><td>{{ p.title }}</td><td><code>{{ p.doneWhen }}</code></td><td>{{ p.autoAdvance ? 'yes' : 'no' }}</td></tr>
</tbody>
</table>
</div>

## About the phases {#phase-notes}

The exact prompt of each phase is listed in [How RPI Runner works](/runner/index.html#the-prompt), and shown on the panel's Graph tab before you start it.

**Research questions** turns the task into questions about the codebase. Its prompt carries your task description, so the panel asks for one first. It needs no sign-off, so it can [auto-advance](/runner/auto-advance.html).

**Research** answers those questions from the code and writes down what exists today, without proposing changes. It can auto-advance too.

**Design discussion** (RPI) proposes the end state and asks the design questions that need your answer. Review it before moving on.

**PRD** and **TDD** (PRD-Oriented) split that step into a product requirements document and a technical design.

**Structure outline** cuts the change into phases, each with its own checks.

**Implement** works through the outline's phases. It counts as done once started, or when every `## Phase N` heading in the outline is marked `## ✅ Phase N`, as after implementing in a chat outside RPI Runner. In Oneshot it is the first phase, so its prompt carries your task description.

**Pull request** runs `visual-pr` to create the pull request and write its description, with a short visual outline of the change. It saves the description as `pr-description.md` in the task directory, so a synced task shows it on the galaxy; without a task it goes to `.agents/pr-descriptions/`, which is no task directory. Once it has started, a synced task links its pull request on the galaxy.

**Brainstorm**, **Draft design**, **Goldfish review** and **Implement** (EGM) follow the [Elephant-Goldfish Model](https://github.com/google/elephant-goldfish-model). They need the `egm` Claude Code plugin ([Getting started](/getting-started.html#_1-check-the-requirements)), and each prompt carries `EGM artifact directory: <task dir>` so EGM's working files land in the task directory:

- **Brainstorm** runs `egm:egm-brainstorm` with your task and is done when `concepts_brief.md` exists.
- **Draft design** runs `egm:egm-draft` on the brief. `design_draft.md` shows while it works; it is done when the final design is saved as `docs/designs/<task>.md`.
- **Goldfish review** runs `egm:egm-review` on the design uninterrupted. Stage reports such as `critic_report.md` show as they appear; it is done when `consolidated_review_report.md` exists.
- **Implement** asks the agent to implement the design following its Detailed Implementation Plan, touching only its Target Files.

Every EGM phase waits for your sign-off.
