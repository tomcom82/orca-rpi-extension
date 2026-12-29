// No build step: Orca strips the types and compiles the JSX when the panel loads.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Code,
  Collapsible,
  EmptyState,
  IconButton,
  Input,
  Link,
  List,
  ListItem,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  set,
  Stack,
  Switch,
  Tab,
  Tabs,
  Text,
  Textarea,
  type PanelContext,
  type Tone
} from 'orca'
import type { GalaxyLogEntry, GalaxyStatus, RunnerConfig, RunnerState } from './protocol'
import type { PhaseStatus } from './workflows'

const NEW_TASK = '__new__'

type TabId = 'graph' | 'artifacts' | 'workspace' | 'auto' | 'galaxy'

/** What the worker last reported; null until it answers. */
const state = atom<RunnerState | null>(null)
/** The task description being typed; null shows the saved one. Survives a tab switch. */
const draft = atom<string | null>(null)
const busy = atom(false)
const error = atom<string | null>(null)
const notice = atom<string | null>(null)
const tab = atom<TabId>('graph')
/** The galaxy sync's status; null until the Galaxy tab first asks. */
const galaxy = atom<GalaxyStatus | null>(null)
/** The server URL being typed; null shows the saved one. */
const galaxyUrl = atom<string | null>(null)
/** The API key being typed; never shown back once saved. */
const galaxyKey = atom('')

const TONES: Record<PhaseStatus, Tone> = {
  done: 'success',
  next: 'accent',
  skipped: 'neutral',
  pending: 'neutral'
}

const LABELS: Record<PhaseStatus, string> = {
  done: '✓ done',
  next: '▶ next',
  skipped: 'skipped',
  pending: 'pending'
}

async function run(action: () => Promise<RunnerState>): Promise<void> {
  set(busy, true)
  set(error, null)
  try {
    set(state, await action())
  } catch (e) {
    set(error, (e as Error).message)
  } finally {
    set(busy, false)
  }
}

/** Opens a task document in an Orca tab; it answers no state, so only `error` changes. */
async function open(file: string): Promise<void> {
  set(error, null)
  try {
    await plugin.request('runner.open', { file })
  } catch (e) {
    set(error, (e as Error).message)
  }
}

const configure = (config: RunnerConfig) => run(() => plugin.request('runner.configure', config))

async function start(): Promise<void> {
  // Already starting: a double click or ⌘+Enter would launch a second chat.
  if (read(busy)) return
  const s = read(state)
  const task = read(draft)
  // ⌘+Enter in an empty task box has nothing to start with.
  if (s?.next?.needsTask && !(task ?? s.task).trim()) return
  set(notice, null)
  await run(async () => {
    const answer = await plugin.request(
      'runner.start',
      task === null ? {} : { task },
      { timeoutMs: 90_000 }
    )
    set(draft, null)
    set(notice, `Started ${answer.started} in a new chat.`)
    return answer.state
  })
}

async function loadGalaxy(): Promise<void> {
  try {
    set(galaxy, await plugin.request('galaxy.status'))
  } catch (e) {
    set(error, (e as Error).message)
  }
}

/** Saves the URL and key; the worker answers once it has synced, so "Connected as" shows. */
async function connect(): Promise<void> {
  const g = read(galaxy)
  set(busy, true)
  set(error, null)
  try {
    const url = read(galaxyUrl) ?? g?.url ?? ''
    set(galaxy, await plugin.request('galaxy.connect', { url, key: read(galaxyKey) }, { timeoutMs: 120_000 }))
    set(galaxyKey, '')
    set(galaxyUrl, null)
  } catch (e) {
    set(error, (e as Error).message)
  } finally {
    set(busy, false)
  }
}

function selectTab(value: TabId): void {
  set(tab, value)
  if (value === 'galaxy') void loadGalaxy()
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('runner.changed', (payload) => set(state, payload)))
  ctx.subscriptions.push(plugin.on('galaxy.changed', (payload) => set(galaxy, payload)))
  void run(() => plugin.request('runner.state'))
}

/** One card per phase, top to bottom; the next phase's card holds Start and its prompt. */
function PhaseCards({ s, missingTask }: { s: RunnerState; missingTask: boolean }) {
  const next = s.next
  return (
    <Stack gap="sm">
      {s.phases.map((p) => (
        <Box key={p.id} border={TONES[p.status]} background="card" padding="sm" gap="xs" radius="sm">
          <Row justify="between">
            <Text weight="semibold">{p.title}</Text>
            <Badge tone={TONES[p.status]}>{LABELS[p.status]}</Badge>
          </Row>
          {p.docs.map((file) => (
            <Link key={file} onPress={() => open(file)}>
              {file}
            </Link>
          ))}
          {next && p.id === next.phase ? (
            missingTask ? (
              <Link onPress={() => set(tab, 'workspace')}>Describe the task on the Workspace tab</Link>
            ) : (
              <Stack gap="xs">
                <Button icon="play" tone="accent" disabled={read(busy)} tooltip={next.prompt} onPress={start}>
                  {p.launchedAt ? `Start ${next.title} again` : `Start ${next.title}`}
                </Button>
                <Collapsible title="Prompt">
                  <Code block>{next.prompt}</Code>
                </Collapsible>
              </Stack>
            )
          ) : null}
          {p.status === 'next' && p.launchedAt ? (
            <Text muted size="xs">
              Started <RelativeTime at={p.launchedAt} />; waiting for its document
            </Text>
          ) : null}
        </Box>
      ))}
      {next ? null : (
        <Callout tone="success" icon="check" title="Every phase has started">
          Keep iterating in the open chats, or pick another task.
        </Callout>
      )}
    </Stack>
  )
}

/** Every file of the task directory: a group per phase with documents, latest phase first, then
 *  the files that belong to no phase. */
function DocGroups({ s }: { s: RunnerState }) {
  const groups = [...s.phases].reverse().filter((p) => p.docs.length)
  if (!groups.length && !s.others.length) {
    return <EmptyState icon="file-text" title="No documents yet" description="Each phase saves its document in the task directory." />
  }
  return (
    <Stack gap="md">
      {groups.map((p) => (
        <List key={p.id} label={`${p.title} (${p.docs.length})`}>
          {p.docs.map((file) => (
            <ListItem key={file} title={file} icon="file-text" onPress={() => open(file)} />
          ))}
        </List>
      ))}
      {s.others.length ? (
        <List label={`Other (${s.others.length})`}>
          {s.others.map((file) => (
            <ListItem key={file} title={file} icon="file-text" onPress={() => open(file)} />
          ))}
        </List>
      ) : null}
    </Stack>
  )
}

/** Setup: workflow, task directory and, before the first phase, the task itself. */
function WorkspaceTab({ s, task }: { s: RunnerState; task: string }) {
  const workflow = s.workflows.find((w) => w.id === s.workflowId)
  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Select
          label="Workflow"
          value={s.workflowId}
          options={s.workflows.map((w) => ({ value: w.id, label: w.name }))}
          onChange={(workflowId) => configure({ workflowId })}
        />
        {workflow ? (
          <Text muted size="xs">
            {workflow.description}
          </Text>
        ) : null}
      </Stack>
      <Select
        label="Task directory"
        value={s.taskDir ?? NEW_TASK}
        options={[
          ...s.taskDirs.map((dir) => ({ value: dir, label: dir })),
          { value: NEW_TASK, label: 'New task' }
        ]}
        onChange={(dir) => configure({ taskDir: dir === NEW_TASK ? null : dir })}
      />
      {s.next?.needsTask ? (
        <Stack gap="xs">
          <Textarea
            label="Task"
            placeholder="What should be researched and built?"
            rows={4}
            value={task}
            onChange={(value) => set(draft, value)}
            onSubmit={start}
          />
          <Text muted size="xs">
            ⌘+Enter starts {s.next.title}.
          </Text>
        </Stack>
      ) : null}
    </Stack>
  )
}

/** One switch per phase that may start the next on its own, labeled as the transition; and, for a
 *  workflow with an outline, whether Implement runs its phases back to back. */
function AutoAdvanceTab({ s }: { s: RunnerState }) {
  const switches = s.phases.flatMap((p, i) => {
    const after = s.phases[i + 1]
    return p.id in s.autoAdvance && after ? [{ id: p.id, label: `${p.title} → ${after.title}` }] : []
  })
  const allPhases = s.allPhases === undefined ? null : (
    <Stack gap="xs">
      <Switch
        label="Implement all outline phases back to back"
        checked={s.allPhases}
        onChange={(on) => configure({ allPhases: on })}
      />
      <Text muted size="xs">
        Implement runs every phase of the outline without pausing for manual checks between them; those
        wait for you at the end. Takes effect when Implement starts.
      </Text>
    </Stack>
  )
  if (!switches.length) {
    return (
      <Stack gap="md">
        <Text muted>No phase in this workflow advances on its own.</Text>
        {allPhases}
      </Stack>
    )
  }
  return (
    <Stack gap="md">
      <Stack gap="xs">
        {switches.map(({ id, label }) => (
          <Switch
            key={id}
            label={label}
            checked={s.autoAdvance[id]}
            onChange={(on) => configure({ autoAdvance: { [id]: on } })}
          />
        ))}
        <Text muted size="xs">
          Once the phase's chat finishes and its document is saved, the next phase starts by itself.
          Phases that need your sign-off always wait for you.
        </Text>
      </Stack>
      {allPhases}
    </Stack>
  )
}

/** The galaxy server connection: URL, API key, and whom the server took the key for; and whether
 *  the focused workspace takes part. */
function GalaxyTab({ s }: { s: RunnerState }) {
  const g = read(galaxy)
  if (!g) return <Text muted>Loading…</Text>
  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Switch
          label="Sync this workspace"
          checked={s.galaxy}
          disabled={read(busy)}
          onChange={(on) => configure({ galaxy: on })}
        />
        <Text muted size="xs">
          {s.galaxy
            ? g.switchedOn
              ? 'Its tasks show as planets on the galaxy. Switching off closes them there.'
              : 'Takes part once "Sync to galaxy server" is on.'
            : 'Kept off the galaxy: nothing from this workspace is sent. Switching on sends its tasks as new planets.'}
        </Text>
      </Stack>
      <Input
        label="Server URL"
        placeholder="http://localhost:8787"
        value={read(galaxyUrl) ?? g.url}
        onChange={(value) => set(galaxyUrl, value)}
      />
      <Input
        label="API key"
        type="password"
        placeholder={g.hasKey ? 'Saved; type a new one to replace it' : 'rpi_…'}
        value={read(galaxyKey)}
        onChange={(value) => set(galaxyKey, value)}
        onSubmit={connect}
      />
      <Button icon="cloud" tone="accent" disabled={read(busy)} onPress={connect}>
        Connect
      </Button>
      {!g.switchedOn ? (
        <Callout tone="neutral" icon="info" title="Sync is off">
          Turn on "Sync to galaxy server" in RPI Runner's settings to send this machine's task documents.
        </Callout>
      ) : g.error ? (
        <Callout tone="danger" icon="error" title="Galaxy server">
          {g.error}
        </Callout>
      ) : g.enabled && g.owner ? (
        <Badge tone="success">{`Connected as ${g.owner}`}</Badge>
      ) : g.enabled ? (
        <Text muted size="xs">
          Syncing; the server names the key's owner once a task with documents is sent.
        </Text>
      ) : (
        <Text muted size="xs">
          Enter the server URL and API key to start syncing.
        </Text>
      )}
      <GalaxyLog entries={g.log ?? []} />
    </Stack>
  )
}

/** The last sync events, newest first: errors first catch the eye, repeats show as ×n. */
function GalaxyLog({ entries }: { entries: GalaxyLogEntry[] }) {
  const errors = entries.filter((e) => e.level === 'error').length
  const title = `Log (${entries.length}${errors ? `, ${errors} ${errors === 1 ? 'error' : 'errors'}` : ''})`
  return (
    <Collapsible title={title}>
      {entries.length ? (
        <Stack gap="xs">
          {entries.map((e, i) => (
            <Row key={`${e.at}-${i}`} gap="xs" align="start">
              <Badge tone={e.level === 'error' ? 'danger' : 'neutral'}>{e.level}</Badge>
              <Stack gap="none">
                <Text size="xs">{e.count > 1 ? `${e.message} (×${e.count})` : e.message}</Text>
                <Text muted size="xs">
                  <RelativeTime at={e.at} />
                </Text>
              </Stack>
            </Row>
          ))}
        </Stack>
      ) : (
        <Text muted size="xs">
          Nothing yet. Starting, stopping and every failure talking to the server show here.
        </Text>
      )}
    </Collapsible>
  )
}

export default function Panel() {
  const s = read(state)
  const err = read(error)
  const done = read(notice)

  if (!s) {
    return err ? (
      <Callout tone="danger" icon="error" title="Could not read the workspace">
        {err}
      </Callout>
    ) : (
      <Text muted>Loading…</Text>
    )
  }
  if (!s.workspace) {
    return <EmptyState icon="folder" title="No workspace" description="Focus a workspace to run a workflow in it." />
  }

  const task = read(draft) ?? s.task
  const missingTask = !!s.next?.needsTask && !task.trim()

  return (
    <Stack gap="md">
      <Row justify="between">
        <Text muted size="xs" truncate>
          {s.workspace.name}
        </Text>
        <IconButton
          icon="refresh"
          label="Refresh"
          variant="ghost"
          size="sm"
          disabled={read(busy)}
          onPress={() => run(() => plugin.request('runner.state'))}
        />
      </Row>

      <Tabs label="Runner" value={read(tab)} onChange={(value) => selectTab(value as TabId)}>
        <Tab value="graph" label="Graph" icon="branch">
          <PhaseCards s={s} missingTask={missingTask} />
        </Tab>
        <Tab value="artifacts" label="Artifacts" icon="file-text">
          <DocGroups s={s} />
        </Tab>
        <Tab value="workspace" label="Workspace" icon="folder">
          <WorkspaceTab s={s} task={task} />
        </Tab>
        <Tab value="auto" label="Auto-advance" icon="play">
          <AutoAdvanceTab s={s} />
        </Tab>
        <Tab value="galaxy" label="Galaxy" icon="globe">
          <GalaxyTab s={s} />
        </Tab>
      </Tabs>

      {done ? <Badge tone="success">{done}</Badge> : null}
      {err ? (
        <Callout tone="danger" icon="error" title="Could not run">
          {err}
        </Callout>
      ) : null}
    </Stack>
  )
}
