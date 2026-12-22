// Short messages at the bottom of the page, as in the mockup: what just happened in Orca or S3.
// State actions add them; each one goes away on its own after TOAST_MS, or when clicked.
import { signal } from '@preact/signals'

/** Plain text, or a part shown bold or as code. */
export type ToastPart = string | { b: string } | { code: string }
export type Toast = { id: number; parts: ToastPart[] }

/** How long a toast stays. */
export const TOAST_MS = 5000
/** At most this many at once; the oldest goes first. */
export const MAX_TOASTS = 4

export const toasts = signal<readonly Toast[]>([])

let nextId = 1

export function toast(...parts: ToastPart[]): number {
  const id = nextId++
  toasts.value = [...toasts.value, { id, parts }].slice(-MAX_TOASTS)
  setTimeout(() => dismissToast(id), TOAST_MS)
  return id
}

export function dismissToast(id: number): void {
  if (toasts.value.some((t) => t.id === id)) toasts.value = toasts.value.filter((t) => t.id !== id)
}

/** A toast as plain text, for tests and screen readers. */
export function toastText(t: Toast): string {
  return t.parts.map((p) => (typeof p === 'string' ? p : 'b' in p ? p.b : p.code)).join('')
}
