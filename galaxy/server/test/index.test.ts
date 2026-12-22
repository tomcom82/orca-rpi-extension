import { describe, expect, it } from 'vitest'
import type { TaskView } from '@protocol'
import { GalaxyIndex, keyRecordKey, keyRevokedKey, sha256 } from '../src/galaxy-index'
import { memoryStore } from '../src/store'
import { keyRecord, taskState } from './helpers'

function task(id: string, overrides: Partial<TaskView> = {}): TaskView {
  return { ...taskState(), id, owner: 'tom', createdAt: '2026-12-20T00:00:00.000Z', closedAt: null, ...overrides }
}

describe('GalaxyIndex.load', () => {
  it('rebuilds tasks and keys from a filled store', async () => {
    const store = memoryStore({
      'tasks/t1/task.json': JSON.stringify(task('t1')),
      'tasks/t1/docs/04-prd-x.md': '# PRD',
      'tasks/t2/task.json': JSON.stringify(task('t2', { project: 'other', createdAt: '2026-12-19T00:00:00.000Z' })),
      'tasks/t3/task.json': JSON.stringify(task('t3', { closedAt: '2026-12-21T00:00:00.000Z' })),
      'tasks/broken/task.json': '{not json',
      [keyRecordKey('k1')]: JSON.stringify(keyRecord('k1', 'tom', 'key-1')),
      [keyRecordKey('k2')]: JSON.stringify(keyRecord('k2', 'alice', 'key-2')),
      [keyRevokedKey('k2')]: '{}',
    })
    const index = await GalaxyIndex.load(store)

    expect(index.task('t1')).toEqual(task('t1'))
    expect(index.task('t3')?.closedAt).toBe('2026-12-21T00:00:00.000Z')
    expect(index.task('broken')).toBeUndefined()
    expect(index.openTasks().map((t) => t.id)).toEqual(['t2', 't1'])
    expect(index.projects().map((p) => [p.name, p.tasks.map((t) => t.id)])).toEqual([
      ['orca-rpi-extension', ['t1']],
      ['other', ['t2']],
    ])

    expect(index.ownerOf(sha256('key-1'))).toBe('tom')
    expect(index.ownerOf(sha256('key-2'))).toBeNull()
    expect(index.keyList().map((k) => [k.keyId, k.name, k.revoked])).toEqual([
      ['k1', 'tom', false],
      ['k2', 'alice', true],
    ])
  })

  it('reflects applied writes', async () => {
    const index = await GalaxyIndex.load(memoryStore())
    index.apply({ kind: 'task', task: task('t1') })
    index.apply({ kind: 'key', key: keyRecord('k1', 'tom', 'key-1') })
    expect(index.projects()).toHaveLength(1)
    expect(index.ownerOf(sha256('key-1'))).toBe('tom')
    index.apply({ kind: 'task', task: task('t1', { closedAt: '2026-12-21T00:00:00.000Z' }) })
    index.apply({ kind: 'revoke', keyId: 'k1' })
    expect(index.projects()).toEqual([])
    expect(index.ownerOf(sha256('key-1'))).toBeNull()
  })
})
