// No build step: Orca strips the types and compiles the JSX when the panel loads.
import {
  atom,
  Badge,
  Button,
  Callout,
  Code,
  EmptyState,
  Heading,
  IconButton,
  Link,
  List,
  ListItem,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  Separator,
  set,
  Stack,
  Switch,
  Text,
  Textarea,
  type IconName,
  type PanelContext
} from 'orca'
import type { RunnerConfig, RunnerState } from './protocol'
import type { PhaseStatus } from './workflows'

const NEW_TASK = '__new__'

/** What the worker last reported; null until it answers. */
const state = atom<RunnerState | null>(null)
/** The task description being typed; null shows the saved one. */
const draft = atom<string | null>(null)
const busy = atom(false)
const error = atom<string | null>(null)
const notice = atom<string | null>(null)

const ICONS: Record<PhaseStatus, IconName> = {
  done: 'check',
  skipped: 'next',
  next: 'play',
  pending: 'more'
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
  const task = read(draft)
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

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('runner.changed', (payload) => set(state, payload)))
  void run(() => plugin.request('runner.state'))
}

function Phases({ s }: { s: RunnerState }) {
  return (
    <List label="Phases">
      {s.phases.map((p) => (
        <ListItem
          title={p.title}
          icon={ICONS[p.status]}
          current={p.status === 'next'}
          description={p.status === 'skipped' ? 'Skipped' : undefined}
        >
          {p.docs.map((file) => (
            <Link key={file} onPress={() => open(file)}>
              {file}
            </Link>
          ))}
          {p.status === 'next' && p.launchedAt ? (
            <Text muted size="xs">
              Started <RelativeTime at={p.launchedAt} />; waiting for its document
            </Text>
          ) : null}
        </ListItem>
      ))}
    </List>
  )
}

export default function Panel() {
  const s = read(state)
  const isBusy = read(busy)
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

  const workflow = s.workflows.find((w) => w.id === s.workflowId)
  const task = read(draft) ?? s.task
  const next = s.next
  const missingTask = !!next?.needsTask && !task.trim()

  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading level={2}>Workflow runner</Heading>
        <IconButton
          icon="refresh"
          label="Refresh"
          variant="ghost"
          size="sm"
          disabled={isBusy}
          onPress={() => run(() => plugin.request('runner.state'))}
        />
      </Row>
      <Text muted size="xs" truncate>
        {s.workspace.name}
      </Text>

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

      <Separator />
      <Phases s={s} />

      {next?.needsTask ? (
        <Textarea
          label="Task"
          placeholder="What should be researched and built?"
          rows={4}
          value={task}
          onChange={(value) => set(draft, value)}
        />
      ) : null}

      {next ? (
        <Stack gap="xs">
          <Button
            icon="play"
            tone="accent"
            disabled={isBusy || missingTask}
            tooltip={missingTask ? 'Describe the task first' : next.prompt}
            onPress={start}
          >
            {s.phases.find((p) => p.id === next.phase)?.launchedAt
              ? `Start ${next.title} again`
              : `Start ${next.title}`}
          </Button>
          {missingTask ? null : <Code block>{next.prompt}</Code>}
        </Stack>
      ) : (
        <Callout tone="success" icon="check" title="Every phase has started">
          Keep iterating in the open chats, or pick another task.
        </Callout>
      )}

      {done ? <Badge tone="success">{done}</Badge> : null}
      {err ? (
        <Callout tone="danger" icon="error" title="Could not run">
          {err}
        </Callout>
      ) : null}

      <Separator />
      <Switch
        label="Auto-advance"
        checked={s.autoAdvance}
        onChange={(autoAdvance) => configure({ autoAdvance })}
      />
      <Text muted size="xs">
        When the chat for research questions or research finishes and its document is saved, start
        the next phase. Phases that need your sign-off (design, PRD, TDD, outline, implement)
        always wait for you.
      </Text>
    </Stack>
  )
}
