import { describe, expect, it } from 'vitest'
import type { Project, TaskView } from '@protocol'
import { keyRevokedKey } from '../src/galaxy-index'
import { ALICE_KEY, closeTask, json, putTask, setup, taskState, webRequest } from './helpers'

describe('PUT /api/tasks/:taskId', () => {
  it('creates a task stamped with owner and createdAt, stores it and publishes task.updated', async () => {
    const { app, store, published } = await setup()
    const res = await putTask(app, 't1', taskState({ ready: true }))
    expect(res.status).toBe(201)
    const expected: TaskView = {
      ...taskState({ ready: true }),
      // A runner from before the flag sends none: not working.
      working: false,
      workingOn: null,
      id: 't1',
      owner: 'tom',
      createdAt: '2026-12-21T10:00:00.000Z',
      closedAt: null,
    }
    expect(await res.json()).toEqual(expected)
    expect(JSON.parse((await store.get('tasks/t1/task.json'))!)).toEqual(expected)
    // The website's copy carries the latest Start request; task.json does not.
    expect(published).toEqual([{ type: 'task.updated', task: { ...expected, start: null } }])
  })

  it('keeps createdAt on later updates', async () => {
    const { app, advance } = await setup()
    await putTask(app, 't1')
    advance(60_000)
    const res = await putTask(app, 't1', taskState({ phase: 'tdd' }))
    expect(res.status).toBe(200)
    const task = await json(res)
    expect(task.createdAt).toBe('2026-12-21T10:00:00.000Z')
    expect(task.phase).toBe('tdd')
  })

  it('refuses another owner with 403', async () => {
    const { app } = await setup()
    await putTask(app, 't1')
    expect((await putTask(app, 't1', taskState({ ready: true }), ALICE_KEY)).status).toBe(403)
  })

  it('refuses a closed task with 409', async () => {
    const { app } = await setup()
    await putTask(app, 't1')
    await closeTask(app, 't1')
    expect((await putTask(app, 't1')).status).toBe(409)
  })

  it('answers 400 for a body that is not a TaskState or a bad task id', async () => {
    const { app } = await setup()
    expect((await putTask(app, 't1', { project: 'x' })).status).toBe(400)
    expect((await putTask(app, 't1', taskState({ ready: 'yes' as unknown as boolean }))).status).toBe(400)
    expect((await putTask(app, 'a.b', taskState())).status).toBe(400)
  })

  it('keeps the working flag, and refuses one that is not a boolean', async () => {
    const { app } = await setup()
    expect((await json(await putTask(app, 't1', taskState({ working: true })))).working).toBe(true)
    expect((await json(await putTask(app, 't1', taskState({ working: false })))).working).toBe(false)
    expect((await putTask(app, 't1', { ...taskState(), working: 'yes' })).status).toBe(400)
    // What it works on is kept only while working.
    expect((await json(await putTask(app, 't1', taskState({ working: true, workingOn: 'prd' })))).workingOn).toBe('prd')
    expect((await json(await putTask(app, 't1', taskState({ working: false, workingOn: 'prd' })))).workingOn).toBeNull()
    expect((await putTask(app, 't1', { ...taskState(), workingOn: 3 })).status).toBe(400)
  })

  it('names the star owner/repo from remote and stores no URL', async () => {
    const { app, store } = await setup()
    const res = await putTask(app, 't1', { ...taskState({ project: 'shop-local' }), remote: 'git@github.com:Acme/Shop.git' })
    expect(res.status).toBe(201)
    expect((await json(res)).project).toBe('acme/shop')
    const stored = JSON.parse((await store.get('tasks/t1/task.json'))!)
    expect(stored.project).toBe('acme/shop')
    expect(stored).not.toHaveProperty('remote')
  })

  it('keeps the sent project when remote names no repository, and refuses a non-string remote', async () => {
    const { app } = await setup()
    const local = taskState({ project: 'shop-local' })
    expect((await json(await putTask(app, 't1', { ...local, remote: '/local/path' }))).project).toBe('shop-local')
    expect((await json(await putTask(app, 't1', { ...local, remote: null }))).project).toBe('shop-local')
    expect((await putTask(app, 't1', { ...local, remote: 42 })).status).toBe(400)
  })

  it('puts clones of one repository on one star, over SSH and HTTPS', async () => {
    const { app } = await setup()
    await putTask(app, 't1', { ...taskState({ project: 'shop-rebuild' }), remote: 'git@github.com:Acme/Shop.git' })
    await putTask(app, 't2', { ...taskState({ project: 'shop', worktree: 'w2' }), remote: 'https://github.com/acme/shop' }, ALICE_KEY)
    const galaxy = await json<Project[]>(await webRequest(app, '/api/galaxy'))
    expect(galaxy.map((p) => [p.name, p.tasks.map((t) => t.id)])).toEqual([['acme/shop', ['t1', 't2']]])
  })

  it('refuses a result link that is not http(s)', async () => {
    const { app } = await setup()
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '']) {
      expect((await putTask(app, 't1', taskState({ result: { kind: 'pr', url } }))).status).toBe(400)
    }
    expect((await putTask(app, 't1', taskState({ result: { kind: 'pr', url: 'https://github.com/a/b/pull/1' } }))).status).toBe(201)
  })

  it('lists open tasks grouped by project in GET /api/galaxy', async () => {
    const { app } = await setup()
    await putTask(app, 't1')
    await putTask(app, 't2', taskState({ project: 'another', worktree: 'w2' }))
    await putTask(app, 't3', taskState({ worktree: 'w3' }), ALICE_KEY)
    await closeTask(app, 't3', ALICE_KEY)
    const galaxy = await json<Project[]>(await webRequest(app, '/api/galaxy'))
    expect(galaxy.map((p) => [p.name, p.tasks.map((t) => t.id)])).toEqual([
      ['another', ['t2']],
      ['orca-rpi-extension', ['t1']],
    ])
  })
})

describe('POST /api/tasks/:taskId/close', () => {
  it('sets closedAt once and publishes task.closed once', async () => {
    const { app, store, published, advance } = await setup()
    await putTask(app, 't1')
    advance(1_000)
    const first = await closeTask(app, 't1')
    expect(first.status).toBe(200)
    expect((await json(first)).closedAt).toBe('2026-12-21T10:00:01.000Z')

    advance(1_000)
    const second = await closeTask(app, 't1')
    expect(second.status).toBe(200)
    expect((await json(second)).closedAt).toBe('2026-12-21T10:00:01.000Z')
    expect(JSON.parse((await store.get('tasks/t1/task.json'))!).closedAt).toBe('2026-12-21T10:00:01.000Z')
    expect(published.filter((e) => (e as { type: string }).type === 'task.closed')).toEqual([
      { type: 'task.closed', taskId: 't1', project: 'orca-rpi-extension', closedAt: '2026-12-21T10:00:01.000Z' },
    ])
  })

  it('refuses another owner and an unknown task', async () => {
    const { app } = await setup()
    await putTask(app, 't1')
    expect((await closeTask(app, 't1', ALICE_KEY)).status).toBe(403)
    expect((await closeTask(app, 'nope')).status).toBe(404)
  })
})

describe('GET /api/events', () => {
  it('streams published events as SSE', async () => {
    const { app } = await setup()
    const controller = new AbortController()
    const res = await webRequest(app, '/api/events', { signal: controller.signal })
    expect(res.headers.get('Content-Type')).toContain('text/event-stream')
    const reader = res.body!.getReader()
    const decoder = new TextDecoder()
    let text = decoder.decode((await reader.read()).value)
    expect(text).toContain(': connected')

    await putTask(app, 't1')
    while (!text.includes('event: task.updated')) text += decoder.decode((await reader.read()).value)
    expect(text).toMatch(/event: task\.updated\ndata: \{"type":"task\.updated","task":\{.*"id":"t1"/)
    await reader.cancel()
    controller.abort()
  })

  it('first sends who is connected, the stream’s own person included', async () => {
    const { app, deps, presence } = await setup()
    const controller = new AbortController()
    const reader = (await webRequest(app, '/api/events', { signal: controller.signal })).body!.getReader()
    const decoder = new TextDecoder()
    let text = ''
    while (!text.includes('event: presence.changed\ndata: ')) text += decoder.decode((await reader.read()).value)
    while (!text.endsWith('\n\n')) text += decoder.decode((await reader.read()).value)
    expect(text).toBe(
      ': connected\n\nevent: presence.changed\ndata: {"type":"presence.changed","people":[{"name":"tom","website":true,"runner":false}]}\n\n',
    )
    expect(presence).toHaveLength(1)

    await reader.cancel()
    controller.abort()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(deps.presence.list()).toEqual([])
    expect(presence.at(-1)).toEqual({ type: 'presence.changed', people: [] })
  })

  it('ends an open stream once its key is revoked', async () => {
    const { app, deps, store } = await setup(undefined, { checkMs: 10 })
    const res = await webRequest(app, '/api/events')
    const reader = res.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toContain(': connected')

    await store.put(keyRevokedKey('k-tom'), '{}', 'application/json')
    await deps.index.reloadKeys(store)
    // The next check finds the session gone and closes the stream: the browser then reconnects,
    // gets a 401 and shows the login card. Who is connected may still arrive first.
    let read = await reader.read()
    while (!read.done && new TextDecoder().decode(read.value).includes('presence.changed')) read = await reader.read()
    expect(read.done).toBe(true)
  })
})
