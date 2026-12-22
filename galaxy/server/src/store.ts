// Where the galaxy keeps everything. S3 (MinIO locally) is the only source of truth; tests use
// memoryStore(). There is deliberately no delete: the archive only grows.
import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  paginateListObjectsV2,
} from '@aws-sdk/client-s3'

export interface BlobStore {
  get(key: string): Promise<string | null>
  put(key: string, body: string, contentType: string): Promise<void>
  /** Append-only writes (comments, markers, keys): false, and nothing written, if the key exists. */
  putIfAbsent(key: string, body: string, contentType: string): Promise<boolean>
  /** Every key under the prefix, in key order. */
  list(prefix: string): AsyncIterable<string>
}

export function memoryStore(initial: Record<string, string> = {}): BlobStore {
  const blobs = new Map<string, string>(Object.entries(initial))
  return {
    async get(key) {
      return blobs.get(key) ?? null
    },
    async put(key, body) {
      blobs.set(key, body)
    },
    async putIfAbsent(key, body) {
      if (blobs.has(key)) return false
      blobs.set(key, body)
      return true
    },
    async *list(prefix) {
      const keys = [...blobs.keys()].filter((key) => key.startsWith(prefix)).sort()
      yield* keys
    },
  }
}

export type S3Config = {
  bucket: string
  region: string
  /** e.g. http://localhost:9000 for MinIO; unset for AWS. */
  endpoint?: string
  accessKeyId?: string
  secretAccessKey?: string
  /** MinIO needs path-style URLs. */
  forcePathStyle?: boolean
  /** Send `If-None-Match: *` for putIfAbsent (default). Off: HEAD then PUT, safe with one server. */
  conditionalWrites?: boolean
}

/** S3 settings from the environment; the endpoint default reaches the docker-compose S3 from the
 *  host. There is no default key: without S3_ACCESS_KEY_ID the AWS SDK's own credential chain runs. */
export function s3ConfigFromEnv(env: Record<string, string | undefined> = process.env): S3Config {
  return {
    bucket: env.S3_BUCKET || 'rpi-artifacts',
    region: env.S3_REGION || 'us-east-1',
    // Set S3_ENDPOINT to an empty string for AWS.
    endpoint: env.S3_ENDPOINT === undefined ? 'http://localhost:9000' : env.S3_ENDPOINT || undefined,
    accessKeyId: env.S3_ACCESS_KEY_ID || undefined,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY || undefined,
    forcePathStyle: env.S3_FORCE_PATH_STYLE !== 'false',
    conditionalWrites: env.S3_CONDITIONAL_WRITES !== 'false',
  }
}

/** Creates the bucket when it does not exist yet, so a fresh local S3 needs no setup step. */
export async function ensureBucket(cfg: S3Config): Promise<void> {
  const client = s3Client(cfg)
  try {
    await client.send(new HeadBucketCommand({ Bucket: cfg.bucket }))
  } catch {
    try {
      await client.send(new CreateBucketCommand({ Bucket: cfg.bucket }))
    } catch (error) {
      // Another process (server or keys command) created it in the meantime.
      const name = (error as { name?: string }).name
      if (name !== 'BucketAlreadyOwnedByYou' && name !== 'BucketAlreadyExists') throw error
    }
  }
}

function s3Client(cfg: S3Config): S3Client {
  return new S3Client({
    region: cfg.region,
    endpoint: cfg.endpoint,
    forcePathStyle: cfg.forcePathStyle,
    credentials:
      cfg.accessKeyId && cfg.secretAccessKey
        ? { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey }
        : undefined,
  })
}

/** `client` is for tests; the server passes none. */
export function s3Store(cfg: S3Config, client: Pick<S3Client, 'send'> = s3Client(cfg)): BlobStore {
  const Bucket = cfg.bucket

  async function exists(key: string): Promise<boolean> {
    try {
      await client.send(new HeadObjectCommand({ Bucket, Key: key }))
      return true
    } catch (error) {
      if (status(error) === 404) return false
      throw error
    }
  }

  return {
    async get(key) {
      try {
        const out = await client.send(new GetObjectCommand({ Bucket, Key: key }))
        return (await out.Body?.transformToString('utf-8')) ?? ''
      } catch (error) {
        if (status(error) === 404) return null
        throw error
      }
    },
    async put(key, body, contentType) {
      await client.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType }))
    },
    async putIfAbsent(key, body, contentType) {
      if (cfg.conditionalWrites === false) {
        if (await exists(key)) return false
        await client.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType }))
        return true
      }
      try {
        await client.send(
          new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType, IfNoneMatch: '*' }),
        )
        return true
      } catch (error) {
        // 412: the key exists. 409: a concurrent conditional write to the same key won.
        const code = status(error)
        if (code === 412 || code === 409) return false
        throw error
      }
    },
    async *list(prefix) {
      for await (const page of paginateListObjectsV2({ client: client as S3Client }, { Bucket, Prefix: prefix })) {
        for (const object of page.Contents ?? []) if (object.Key) yield object.Key
      }
    },
  }
}

function status(error: unknown): number | undefined {
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } }
  if (e?.name === 'NoSuchKey' || e?.name === 'NotFound') return 404
  return e?.$metadata?.httpStatusCode
}
