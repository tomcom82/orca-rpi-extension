import { HeadObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3'
import { describe, expect, it } from 'vitest'
import { s3ConfigFromEnv, s3Store, type S3Config } from '../src/store'

const CFG: S3Config = { bucket: 'b', region: 'us-east-1' }

/** An S3 error as the SDK throws it. */
const s3Error = (name: string, httpStatusCode: number) => Object.assign(new Error(name), { name, $metadata: { httpStatusCode } })

/** A client whose `send` records each command and answers with `answer`. */
function fakeClient(answer: (cmd: unknown) => unknown) {
  const sent: object[] = []
  const client = {
    async send(cmd: object) {
      sent.push(cmd)
      const out = answer(cmd)
      if (out instanceof Error) throw out
      return out
    },
  } as unknown as Pick<S3Client, 'send'>
  return { client, sent }
}

describe('s3Store.putIfAbsent', () => {
  it('sends If-None-Match: * and answers true when written', async () => {
    const { client, sent } = fakeClient(() => ({}))
    expect(await s3Store(CFG, client).putIfAbsent('k', 'v', 'text/plain')).toBe(true)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toBeInstanceOf(PutObjectCommand)
    expect((sent[0] as PutObjectCommand).input).toMatchObject({ Bucket: 'b', Key: 'k', Body: 'v', IfNoneMatch: '*' })
  })

  it('answers false on 412 (the key exists) and 409 (a concurrent write won)', async () => {
    for (const code of [412, 409]) {
      const { client } = fakeClient(() => s3Error('PreconditionFailed', code))
      expect(await s3Store(CFG, client).putIfAbsent('k', 'v', 'text/plain')).toBe(false)
    }
  })

  it('throws any other failure', async () => {
    const { client } = fakeClient(() => s3Error('AccessDenied', 403))
    await expect(s3Store(CFG, client).putIfAbsent('k', 'v', 'text/plain')).rejects.toThrow('AccessDenied')
  })

  it('without conditional writes: HEAD first, and no PUT when the key exists', async () => {
    const exists = fakeClient(() => ({}))
    expect(await s3Store({ ...CFG, conditionalWrites: false }, exists.client).putIfAbsent('k', 'v', 'text/plain')).toBe(false)
    expect(exists.sent.map((c) => c.constructor)).toEqual([HeadObjectCommand])

    const missing = fakeClient((cmd) => (cmd instanceof HeadObjectCommand ? s3Error('NotFound', 404) : {}))
    expect(await s3Store({ ...CFG, conditionalWrites: false }, missing.client).putIfAbsent('k', 'v', 'text/plain')).toBe(true)
    expect(missing.sent.map((c) => c.constructor)).toEqual([HeadObjectCommand, PutObjectCommand])
    expect((missing.sent[1] as PutObjectCommand).input.IfNoneMatch).toBeUndefined()
  })
})

describe('s3ConfigFromEnv', () => {
  it('has no default credentials', () => {
    const cfg = s3ConfigFromEnv({})
    expect(cfg.accessKeyId).toBeUndefined()
    expect(cfg.secretAccessKey).toBeUndefined()
    expect(s3ConfigFromEnv({ S3_ACCESS_KEY_ID: 'a', S3_SECRET_ACCESS_KEY: 's' })).toMatchObject({ accessKeyId: 'a', secretAccessKey: 's' })
  })
})
