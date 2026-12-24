// Who is signed in on the website: the key name, null when signed out, undefined while the page
// still asks the server (GET /api/session).
import { signal } from '@preact/signals'

export const me = signal<string | null | undefined>(undefined)
