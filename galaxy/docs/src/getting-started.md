# Getting started

Install RPI Runner in Orca, run the first phase of a task, and connect to a galaxy. Takes about ten minutes.

## 1. Check the requirements

| You need | Why |
| --- | --- |
| Orca 1.4.259 or later | RPI Runner is an Orca plugin and starts each phase through the `orca` CLI. |
| Claude Code or Codex | The agent that runs each phase. Pick it in the plugin settings. |
| The `rpi` and `describe-pr` skills | Every phase prompt calls one of them. |
| The `egm` Claude Code plugin | Only for the [EGM workflow](/workflows/index.html#egm). |

Install the skills:

```sh
npx skills add tomcom82/skills
```

For EGM, also install its plugin in Claude Code:

```sh
claude plugin marketplace add google/elephant-goldfish-model
claude plugin install egm@egm
```

## 2. Install RPI Runner

The plugin lives in the `plugin/` folder of the repository. Orca cannot install a plugin straight from a Git URL, so clone the repository and install the folder. Install from `main`, which has the newest version:

```sh
git clone --depth 1 https://github.com/tomcom82/orca-rpi-extension
orca plugin install ./orca-rpi-extension/plugin
```

Orca lists what the plugin may access ([seven capabilities](/reference/settings.html)) and asks you to approve them before it installs anything.

To update later, pull and install again:

```sh
git -C orca-rpi-extension pull
orca plugin install ./orca-rpi-extension/plugin
```

Orca asks for approval again when the capabilities changed.

## 3. Pick your agent

Open **Settings → Plugins → RPI Runner**:

| Setting | Default | Set it to |
| --- | --- | --- |
| Agent | Claude Code | Codex, if you use Codex. Codex prompts start with `$rpi` instead of `/rpi`. |
| Open phases as | Chat | Terminal, if you prefer the agent's terminal UI. |
| Switch to the new chat | on | off, to stay where you are when a phase starts. |
| orca CLI path | empty | Only needed if RPI Runner cannot find the CLI. See [How it works](/runner/index.html#the-orca-cli). |

All settings are listed in [Settings and capabilities](/reference/settings.html).

## 4. Run your first task

1. Open a worktree in Orca. A worktree on a feature branch works best: the task directory gets the branch's name.
2. Open the **RPI Runner** panel (rocket icon in the right sidebar).
3. On the **Workspace** tab:
   - **Workflow**: pick one. Not sure? Start with **RPI**, or see [when to choose which](/workflows/index.html#when-to-choose-which).
   - **Task directory**: leave it on **New task**.
   - **Task**: describe what should be researched and built.
4. Press **⌘+Enter** in the Task box, or go to the **Graph** tab and press **Start Research questions**.

A new agent chat opens with a prompt like `/rpi research questions; flow: design discussion then outline then implement` followed by your task. When the agent saves its document, the Graph tab marks the phase **✓ done** and offers the next one.

From here on, start each phase with the panel's **Start** button, the status bar item `RPI ▶ <phase>`, or `Mod+Alt+N`. Research questions and Research can [auto-advance](/runner/auto-advance.html) on their own.

## 5. Connect to a galaxy (optional)

The galaxy shows every task of your team as a planet, where you read its documents, comment, and send reviews back to the agent. Skip this step if you work alone.

1. **Get an API key** from whoever runs the galaxy. They create one with `npm run keys -- create --name <you>` (see [Keys and sessions](/hosting/keys.html)). It looks like `rpi_live_…`. To try it on your own machine, run the [local demo](/hosting/local.html).
2. In **Settings → Plugins → RPI Runner**, turn on **Sync to galaxy server**.
3. In the panel's **Galaxy** tab:
   - **Server URL**: for example `https://galaxy.artifact-foundry.nl` or `http://localhost:8787`.
   - **API key**: paste the key. It is stored in the OS keychain, not in the settings.
   - Press **Connect**.
4. The tab shows **Connected as &lt;you&gt;**. Within 15 seconds every task directory with documents shows up as a planet.
5. Open the galaxy in your browser and sign in with the same key.

If Connect fails, the tab shows the server's error. The **Log** below it lists every sync event. See [Galaxy sync](/runner/galaxy-sync.html) for what is sent and when.

## Next steps

- [The panel](/runner/panel.html): every tab and button.
- [Workflows](/workflows/index.html): the phases of each workflow and when each counts as done.
- [Finding your way in the galaxy](/galaxy/index.html): stars, planets, the reader and reviews.
