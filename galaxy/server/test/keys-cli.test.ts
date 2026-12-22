import { describe, expect, it } from 'vitest'
import { sha256 } from '../src/galaxy-index'
import { runKeys, type KeysIo } from '../src/keys-cli'
import { memoryStore, type BlobStore } from '../src/store'

function io(store: BlobStore = memoryStore()) {
  const lines: string[] = []
  let n = 0
  const value: KeysIo = {
    store,
    now: () => new Date('2026-12-21T10:00:00.000Z'),
    print: (line) => lines.push(line),
    random: (bytes) => Buffer.alloc(bytes, ++n),
  }
  return { io: value, lines, store }
}

async function stored(store: BlobStore, prefix: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for await (const key of store.list(prefix)) out[key] = (await store.get(key))!
  return out
}

describe('galaxy keys', () => {
  it('create prints the key once and stores only its SHA-256', async () => {
    const { io: keysIo, lines, store } = io()
    expect(await runKeys(['create', '--name', 'tom'], keysIo)).toBe(0)

    const keyLines = lines.filter((line) => line.startsWith('rpi_live_'))
    expect(keyLines).toHaveLength(1)
    const key = keyLines[0]!

    const files = await stored(store, 'keys/')
    const keyIds = Object.keys(files)
    expect(keyIds).toEqual(['keys/010101010101.json'])
    const raw = files['keys/010101010101.json']!
    expect(raw).not.toContain(key)
    expect(JSON.parse(raw)).toEqual({
      keyId: '010101010101',
      name: 'tom',
      sha256: sha256(key),
      createdAt: '2026-12-21T10:00:00.000Z',
    })
  })

  it('create needs a valid name', async () => {
    const { io: keysIo, store } = io()
    expect(await runKeys(['create'], keysIo)).toBe(2)
    expect(await runKeys(['create', '--name', 'a/b'], keysIo)).toBe(2)
    expect(await stored(store, 'keys/')).toEqual({})
  })

  it('revoke adds a .revoked marker and keeps the key record', async () => {
    const { io: keysIo, lines, store } = io()
    await runKeys(['create', '--name', 'alice'], keysIo)
    const before = await stored(store, 'keys/')
    expect(await runKeys(['revoke', 'alice'], keysIo)).toBe(0)

    const after = await stored(store, 'keys/')
    expect(Object.keys(after).sort()).toEqual(['keys/010101010101.json', 'keys/010101010101.revoked'])
    expect(after['keys/010101010101.json']).toBe(before['keys/010101010101.json'])
    expect(lines.at(-1)).toBe('Revoked key 010101010101 (alice)')

    expect(await runKeys(['revoke', 'alice'], keysIo)).toBe(1)
  })

  it('list shows names and state, never keys or hashes', async () => {
    const { io: keysIo, lines } = io()
    await runKeys(['create', '--name', 'tom'], keysIo)
    await runKeys(['create', '--name', 'alice'], keysIo)
    await runKeys(['revoke', 'alice'], keysIo)
    const key = lines.find((line) => line.startsWith('rpi_live_'))!
    lines.length = 0
    expect(await runKeys(['list'], keysIo)).toBe(0)
    expect(lines).toEqual([
      '010101010101  tom  2026-12-21T10:00:00.000Z  live',
      '030303030303  alice  2026-12-21T10:00:00.000Z  revoked',
    ])
    expect(lines.join('\n')).not.toContain(key)
    expect(lines.join('\n')).not.toContain(sha256(key))
  })

  it('prints usage for an unknown command', async () => {
    const { io: keysIo, lines } = io()
    expect(await runKeys(['nope'], keysIo)).toBe(2)
    expect(lines[0]).toContain('usage: galaxy keys')
  })
})
