import { describe, expect, it } from 'vitest'
import { memoryStore } from '../src/store'

describe('memoryStore', () => {
  it('putIfAbsent refuses an existing key and keeps the first body', async () => {
    const store = memoryStore()
    expect(await store.putIfAbsent('comments/c1.json', 'first', 'application/json')).toBe(true)
    expect(await store.putIfAbsent('comments/c1.json', 'second', 'application/json')).toBe(false)
    expect(await store.get('comments/c1.json')).toBe('first')
  })

  it('put overwrites, get answers null for a missing key', async () => {
    const store = memoryStore()
    await store.put('a', '1', 'text/plain')
    await store.put('a', '2', 'text/plain')
    expect(await store.get('a')).toBe('2')
    expect(await store.get('missing')).toBeNull()
  })

  it('lists keys under a prefix in order', async () => {
    const store = memoryStore({ 'tasks/b/x': '', 'tasks/a/y': '', 'keys/k.json': '' })
    const keys: string[] = []
    for await (const key of store.list('tasks/')) keys.push(key)
    expect(keys).toEqual(['tasks/a/y', 'tasks/b/x'])
  })

  it('has no delete', () => {
    const store = memoryStore() as unknown as Record<string, unknown>
    for (const name of ['delete', 'del', 'remove', 'deleteObject']) expect(store[name]).toBeUndefined()
    expect(Object.keys(store).sort()).toEqual(['get', 'list', 'put', 'putIfAbsent'])
  })
})
