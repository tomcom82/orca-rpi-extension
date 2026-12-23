// The few Node APIs the worker and its tests use. Orca's typings leave Node out, and the plugin
// has no node_modules to pull @types/node from.

declare module 'node:fs/promises' {
  type Dirent = { name: string; isDirectory(): boolean; isFile(): boolean }
  export function readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
  export function stat(path: string): Promise<{ mtimeMs: number }>
  export function access(path: string): Promise<void>
  export function mkdtemp(prefix: string): Promise<string>
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<unknown>
  export function writeFile(path: string, data: string): Promise<void>
  export function readFile(path: string, encoding: "utf8"): Promise<string>
  export function utimes(path: string, atime: Date, mtime: Date): Promise<void>
  export function rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>
}

declare module 'node:child_process' {
  export function execFile(
    file: string,
    args: readonly string[],
    options: { timeout?: number; cwd?: string },
    callback: (error: (Error & { code?: unknown }) | null, stdout: string, stderr: string) => void
  ): unknown
}

declare module 'node:path' {
  export function join(...parts: string[]): string
  export function dirname(path: string): string
  export function relative(from: string, to: string): string
}

declare module 'node:crypto' {
  export function createHash(algorithm: 'sha256'): { update(data: string): { digest(encoding: 'hex'): string } }
  export function randomUUID(): string
}

declare module 'node:os' {
  export function tmpdir(): string
  export function platform(): string
  export function homedir(): string
}
