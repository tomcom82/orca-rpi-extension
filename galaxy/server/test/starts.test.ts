import { describe, expect, it } from 'vitest'
import type { Project, StartRequest, StartView } from '@protocol'
import { keyRecordKey } from '../src/galaxy-index'
import {
  ALICE_KEY,
  closeTask,
  json,
  keyRecord,
  keysUnder,
  login,
  putTask,
  runnerHeaders,
  seededStore,
  setup,
  taskState,
  TOM_KEY,
  webRequest,
} from './helpers'

type App = Awaited<ReturnType<typeof setup>>['app']

const pressStart = (app: App, taskId: string, phase: unknown, cookie?: string) =>
  webRequest(
    app,
    `/api/tasks/${taskId}/starts`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phase }) },
    cookie,
  )

const waiting = (app: App, key = TOM_KEY) => app.request('/api/starts', { headers: runnerHeaders(key) })

const answer = (app: App, taskId: string, startId: string, state: 'started' | 'refused', reason?: string, key = TOM_KEY) =>
  app.request(`/api/tasks/${taskId}/starts/${startId}/${state}`, {
    method: 'POST',
    headers: runnerHeaders(key, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(reason ? { reason } : {}),
  })

async function withTask() {
  const ctx = await setup()
  await putTask(ctx.app, 't1', taskState())
  return ctx
}

const served = async (app: App) => (await json<Project[]>(await webRequest(app, '/api/galaxy')))[0]!.tasks[0]!

describe('Start requests', () => {
  it('Start saves a waiting request, which RPI Runner reads and the website sees', async () => {
    const { app, store, published } = await withTask()
    published.length = 0
    const res = await pressStart(app, 't1', 'tdd')
    expect(res.status).toBe(201)
    const start = await json<StartView>(res)
    expect(start).toEqual({ id: 'id-1', phase: 'tdd', createdAt: '2026-12-21T10:00:00.000Z', state: 'waiting', reason: null })
    expect(await keysUnder(store, 'tasks/t1/starts/')).toEqual(['tasks/t1/starts/2026-12-21T10-00-00-000Z-id-1.json'])
    expect(published).toEqual([{ type: 'start.changed', taskId: 't1', start }])
    expect(await json<StartRequest[]>(await waiting(app))).toEqual([
      { id: 'id-1', taskId: 't1', phase: 'tdd', createdAt: '2026-12-21T10:00:00.000Z' },
    ])
    expect((await served(app)).start).toEqual(start)
    // Not in task.json: the stored task stays as RPI Runner sent it.
    expect(JSON.parse((await store.get('tasks/t1/task.json'))!).start).toBeUndefined()
  })

  it('one request waits at a time; a bad phase, an unknown or closed task are refused', async () => {
    const { app } = await withTask()
    expect((await pressStart(app, 't1', 'tdd')).status).toBe(201)
    expect((await pressStart(app, 't1', 'tdd')).status).toBe(409)
    expect((await pressStart(app, 't1', 'Bad Phase')).status).toBe(400)
    expect((await pressStart(app, 't1', 7)).status).toBe(400)
    expect((await pressStart(app, 'nope', 'tdd')).status).toBe(404)
    await closeTask(app, 't1')
    expect((await pressStart(app, 't1', 'tdd')).status).toBe(409)
  })

  it('only the task owner can press Start; anyone else is refused and nothing is written', async () => {
    const { app, store, published } = await withTask()
    published.length = 0
    const res = await pressStart(app, 't1', 'tdd', await login(app, ALICE_KEY))
    expect(res.status).toBe(403)
    expect(await json<{ error: string }>(res)).toEqual({ error: 'only the task owner can start its next phase' })
    expect(await keysUnder(store, 'tasks/t1/starts/')).toEqual([])
    expect(published).toEqual([])
    expect((await served(app)).start).toBeNull()
    expect((await pressStart(app, 't1', 'tdd')).status).toBe(201)
  })

  it('a non-owner gets 403 before the phase is read and while a start is waiting', async () => {
    const { app } = await withTask()
    const alice = await login(app, ALICE_KEY)
    expect((await pressStart(app, 't1', 'Bad Phase', alice)).status).toBe(403)
    expect((await pressStart(app, 't1', undefined, alice)).status).toBe(403)
    expect((await pressStart(app, 't1', 'tdd')).status).toBe(201)
    expect((await pressStart(app, 't1', 'tdd', alice)).status).toBe(403)
  })

  it('a second live key with the owner name can press Start', async () => {
    const laptopKey = 'rpi_live_tom-laptop-secret'
    const ctx = await setup(seededStore({ [keyRecordKey('k-tom-2')]: JSON.stringify(keyRecord('k-tom-2', 'tom', laptopKey)) }))
    await putTask(ctx.app, 't1', taskState())
    expect((await pressStart(ctx.app, 't1', 'tdd', await login(ctx.app, laptopKey))).status).toBe(201)
  })

  it('started: leaves the waiting list, the first answer stands, and a new Start is allowed', async () => {
    const { app, store, published } = await withTask()
    await pressStart(app, 't1', 'tdd')
    published.length = 0
    const res = await answer(app, 't1', 'id-1', 'started')
    expect(res.status).toBe(200)
    expect((await json<StartView>(res)).state).toBe('started')
    expect(published).toEqual([{ type: 'start.changed', taskId: 't1', start: expect.objectContaining({ state: 'started' }) }])
    expect(await json<StartRequest[]>(await waiting(app))).toEqual([])
    // A later refusal changes nothing.
    await answer(app, 't1', 'id-1', 'refused', 'too late')
    expect((await served(app)).start).toMatchObject({ state: 'started', reason: null })
    expect(await keysUnder(store, 'tasks/t1/starts/')).toContain('tasks/t1/starts/id-1.started')
    expect((await pressStart(app, 't1', 'structure-outline')).status).toBe(201)
  })

  it('refused: keeps the reason for the website, also after a restart', async () => {
    const { app, store } = await withTask()
    await pressStart(app, 't1', 'tdd')
    await answer(app, 't1', 'id-1', 'refused', 'TDD is not the next phase; RPI Runner offers PRD')
    expect((await served(app)).start).toMatchObject({ state: 'refused', reason: 'TDD is not the next phase; RPI Runner offers PRD' })
    const restarted = await setup(store)
    expect((await served(restarted.app)).start).toMatchObject({ phase: 'tdd', state: 'refused', reason: 'TDD is not the next phase; RPI Runner offers PRD' })
    expect(await json<StartRequest[]>(await waiting(restarted.app))).toEqual([])
  })

  it('a waiting request survives a restart, and only its owner reads or answers it', async () => {
    const { app, store } = await withTask()
    await pressStart(app, 't1', 'tdd')
    const restarted = await setup(store)
    expect((await json<StartRequest[]>(await waiting(restarted.app))).map((s) => s.id)).toEqual(['id-1'])
    expect(await json<StartRequest[]>(await waiting(restarted.app, ALICE_KEY))).toEqual([])
    expect((await answer(restarted.app, 't1', 'id-1', 'started', undefined, ALICE_KEY)).status).toBe(403)
    expect((await answer(restarted.app, 't1', 'nope', 'started')).status).toBe(404)
    expect((await restarted.app.request('/api/starts')).status).toBe(426)
  })
})
