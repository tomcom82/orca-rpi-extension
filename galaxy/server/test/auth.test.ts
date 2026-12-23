import { describe, expect, it } from 'vitest'
import { keyRecordKey, keyRevokedKey } from '../src/galaxy-index'
import { ALICE_KEY, TOM_KEY, json, keyRecord, putTask, seededStore, setup, taskState } from './helpers'

describe('runner auth', () => {
  it('answers 426 without the protocol header', async () => {
    const { app } = await setup()
    const res = await app.request('/api/tasks/t1', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TOM_KEY}` },
      body: JSON.stringify(taskState()),
    })
    expect(res.status).toBe(426)
  })

  it('answers 426 for another protocol version', async () => {
    const { app } = await setup()
    const res = await app.request('/api/tasks/t1', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TOM_KEY}`, 'X-Galaxy-Protocol': '2' },
      body: JSON.stringify(taskState()),
    })
    expect(res.status).toBe(426)
  })

  it('answers 401 without a key or for a wrong key', async () => {
    const { app } = await setup()
    const none = await app.request('/api/tasks/t1', {
      method: 'PUT',
      headers: { 'X-Galaxy-Protocol': '1' },
      body: JSON.stringify(taskState()),
    })
    expect(none.status).toBe(401)
    expect((await putTask(app, 't1', taskState(), 'rpi_live_wrong')).status).toBe(401)
  })

  it('answers 401 for a revoked key', async () => {
    const { app } = await setup(seededStore({ [keyRevokedKey('k-tom')]: '{}' }))
    expect((await putTask(app, 't1')).status).toBe(401)
    expect((await putTask(app, 't2', taskState(), ALICE_KEY)).status).toBe(201)
  })

  it('takes the owner from the key, not from the body', async () => {
    const { app } = await setup()
    const res = await putTask(app, 't1', { ...taskState(), owner: 'mallory', createdAt: '1999-01-01T00:00:00Z' })
    expect(res.status).toBe(201)
    const task = await json(res)
    expect(task.owner).toBe('tom')
    expect(task.createdAt).toBe('2026-12-21T10:00:00.000Z')
  })

  it('accepts a key created after the server started', async () => {
    const { app, store } = await setup()
    await store.put(keyRecordKey('k-bob'), JSON.stringify(keyRecord('k-bob', 'bob', 'rpi_live_bob')), 'application/json')
    const res = await putTask(app, 't1', taskState(), 'rpi_live_bob')
    expect(res.status).toBe(201)
    expect((await json(res)).owner).toBe('bob')
  })

  it('leaves the website routes open', async () => {
    const { app } = await setup()
    expect((await app.request('/api/galaxy')).status).toBe(200)
  })
})
