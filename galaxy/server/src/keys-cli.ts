// galaxy keys create --name <name> | revoke <name|keyId> | list
// Talks to the bucket directly (S3_* env, defaults to the docker-compose MinIO). A running server
// picks changes up within seconds. The key itself is printed once and never stored: only its SHA-256.
import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { GalaxyIndex, keyRecordKey, keyRevokedKey, sha256, type KeyRecord } from './galaxy-index'
import { ensureBucket, s3ConfigFromEnv, s3Store, type BlobStore } from './store'

export type KeysIo = {
  store: BlobStore
  now: () => Date
  print: (line: string) => void
  random?: (bytes: number) => Buffer
}

const NAME_PATTERN = /^[A-Za-z0-9._-]{1,64}$/

const USAGE = [
  'usage: galaxy keys create --name <name>',
  '       galaxy keys revoke <name|keyId>',
  '       galaxy keys list',
].join('\n')

/** Runs one keys command; answers the exit code. */
export async function runKeys(argv: string[], io: KeysIo): Promise<number> {
  const random = io.random ?? randomBytes
  const [command, ...rest] = argv
  const flag = (name: string) => {
    const at = rest.indexOf(`--${name}`)
    return at >= 0 ? rest[at + 1] : undefined
  }

  if (command === 'create') {
    const name = flag('name')
    if (!name || !NAME_PATTERN.test(name)) {
      io.print('create needs --name <name> (letters, digits, . _ -)')
      return 2
    }
    const keyId = random(6).toString('hex')
    const key = `rpi_live_${random(24).toString('base64url')}`
    const record: KeyRecord = { keyId, name, sha256: sha256(key), createdAt: io.now().toISOString() }
    if (!(await io.store.putIfAbsent(keyRecordKey(keyId), JSON.stringify(record, null, 2), 'application/json'))) {
      io.print(`key id ${keyId} already exists; run create again`)
      return 1
    }
    io.print(`Created key ${keyId} for ${name}. It is shown only this once:`)
    io.print(key)
    return 0
  }

  if (command === 'revoke') {
    const target = flag('name') ?? flag('id') ?? rest[0]
    if (!target) {
      io.print(USAGE)
      return 2
    }
    const index = await GalaxyIndex.load(io.store)
    const live = index.keyList().filter((k) => !k.revoked && (k.name === target || k.keyId === target))
    if (live.length === 0) {
      io.print(`no live key named or with id ${target}`)
      return 1
    }
    for (const k of live) {
      const marker = JSON.stringify({ keyId: k.keyId, revokedAt: io.now().toISOString() })
      await io.store.putIfAbsent(keyRevokedKey(k.keyId), marker, 'application/json')
      io.print(`Revoked key ${k.keyId} (${k.name})`)
    }
    return 0
  }

  if (command === 'list') {
    const index = await GalaxyIndex.load(io.store)
    const keys = index.keyList()
    if (keys.length === 0) io.print('no keys')
    for (const k of keys) io.print(`${k.keyId}  ${k.name}  ${k.createdAt}  ${k.revoked ? 'revoked' : 'live'}`)
    return 0
  }

  io.print(USAGE)
  return 2
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = s3ConfigFromEnv()
  await ensureBucket(config)
  const code = await runKeys(process.argv.slice(2), {
    store: s3Store(config),
    now: () => new Date(),
    print: (line) => console.log(line),
  })
  process.exit(code)
}
