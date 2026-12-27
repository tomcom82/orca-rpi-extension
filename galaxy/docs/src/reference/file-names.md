# File names

RPI Runner decides which phase a file belongs to from its name alone. Only files directly in the task directory count, not files in subfolders such as `reviews/`. For where task directories live and how one is picked, see [Task directories](/runner/task-directories.html).

## How a name is read

1. **Fixed names first.** EGM's files have exact names, such as `concepts_brief.md`. These are case-sensitive.
2. **Numbered names.** Otherwise the name must match `^(?:\d+-)+(.+)\.md$`, case-insensitive: one or more `digits-` prefixes, then a slug, then `.md`. The slug is lowercased and matched against each phase's pattern below.
3. **Anything else** belongs to no phase. The panel lists it under **Other**, and the galaxy under **Other documents**.

| File | Prefix | Slug | Phase |
| --- | --- | --- | --- |
| `03-research-galaxy-docs.md` | `03-` | `research-galaxy-docs` | Research |
| `02-research-questions.md` | `02-` | `research-questions` | Research questions |
| `2026-11-14-research.md` | `2026-11-14-` | `research` | Research |
| `1-2-3-TDD-retries.MD` | `1-2-3-` | `tdd-retries` | TDD |
| `05-outline.md` | `05-` | `outline` | Structure outline |
| `04-prd.md` | `04-` | `prd` | PRD |
| `01-request-galaxy-docs.md` | `01-` | `request-galaxy-docs` | none |
| `research.md` | none | | none: no prefix |
| `03-researchers.md` | `03-` | `researchers` | none: the slug must end or go on with `-` after `research` |

A phase is done when one of its documents exists. When a phase has several, the panel and the galaxy show them in name order, and "newest" means the last one.

## Phase patterns

Matched against the lowercased slug after the prefix. `(-|$)` means the word ends there or goes on with `-`.

| Phase | Slug pattern | Examples |
| --- | --- | --- |
| Research questions | `^research-questions(-\|$)` | `research-questions`, `research-questions-auth` |
| Research | `^research(?!-questions)(-\|$)` | `research`, `research-auth` |
| Design discussion | `^design-discussion(-\|$)` | `design-discussion-auth` |
| PRD | `^(prd\|product-requirements)(-\|$)` | `prd`, `product-requirements-auth` |
| TDD | `^(tdd\|tech-design)(-\|$)` | `tdd`, `tech-design-auth` |
| Structure outline | `^(structure-outline\|outline)(-\|$)` | `structure-outline-auth`, `outline` |

Implement, EGM's Implement and Pull request have no document. They count as done once RPI Runner started them. Implement also counts as done when every `## Phase N` heading of the structure outline is marked `## ✅ Phase N`.

## EGM's fixed names

| Phase | Files | Done when |
| --- | --- | --- |
| Brainstorm | `concepts_brief.md` | It exists |
| Draft design | `design_draft.md` | `docs/designs/<task>.md` exists in the workspace, where `<task>` is the task directory's name |
| Goldfish review | `zoom_out_report.md`, `comprehension_report.md`, `critic_report.md`, `intermediate_zoom_out_report.md`, `implementation_readiness_report.md`, `consolidated_review_report.md`, `goldfish_review_report.md` | `consolidated_review_report.md` exists |

## What the galaxy takes

[Galaxy sync](/runner/galaxy-sync.html) sends a file only when:

- it sits directly in the task directory,
- its name matches `^[A-Za-z0-9._-]+\.md$` (no spaces or other characters), and
- it is 2 MiB or smaller.

EGM's design doc, `docs/designs/<task>.md`, is sent too, under its file name, unless a task document already has that name.

A file that fails these rules stays out of the galaxy, but it still counts for the phase in RPI Runner.

## Generated tables

The workflow tables in [Workflows](/workflows/) are built from the same definitions (`plugin/src/workflows.ts`), so the phase order, done rules and auto-advance flags there always match the plugin.
