// Who owns what. Every task has an owner: the name of the API key whose RPI Runner synced it. The
// header's person filter shows one owner's planets only, and is remembered in localStorage.
import { computed, signal } from '@preact/signals'
import type { TaskView } from '@protocol'
import { groupOpenTasksByProject, projects, view, type ProjectView, type View } from './state'

const PERSON_KEY = 'galaxy.person'

function load(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) || null
  } catch {
    return null
  }
}

function keep(key: string, value: string | null): void {
  try {
    if (value === null) globalThis.localStorage?.removeItem(key)
    else globalThis.localStorage?.setItem(key, value)
  } catch {
    // Storage switched off: remembered until the page reloads.
  }
}

/** The owner whose planets the galaxy shows; null for everyone. */
export const person = signal<string | null>(load(PERSON_KEY))

export function setPerson(name: string | null): void {
  person.value = name
  keep(PERSON_KEY, name)
}

/** Every owner of an open task, by name, with how many tasks each has. */
export const people = computed(() => ownersOf(projects.value))

export function ownersOf(list: readonly ProjectView[]): { name: string; tasks: number }[] {
  const count = new Map<string, number>()
  for (const p of list) for (const t of p.tasks) count.set(t.owner, (count.get(t.owner) ?? 0) + 1)
  return [...count.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, tasks]) => ({ name, tasks }))
}

/**
 * The stars and planets to show: with a person chosen, only their tasks, and only the stars that
 * have one. What is open stays: the task in view, and the star in view with all its planets when
 * none of them is the person's, so a link to it never lands on an empty sky.
 */
export function visibleOf(list: ProjectView[], who: string | null, v: View): ProjectView[] {
  if (who === null) return list
  const taskInView = v.mode === 'planet' || v.mode === 'reader' ? v.taskId : null
  const starInView = v.mode === 'galaxy' ? null : v.project
  const shown = new Map<string, TaskView>()
  for (const p of list) {
    const mine = p.tasks.filter((t) => t.owner === who || t.id === taskInView)
    for (const t of mine.length || p.name !== starInView ? mine : p.tasks) shown.set(t.id, t)
  }
  return groupOpenTasksByProject(shown)
}

export const visibleProjects = computed(() => visibleOf(projects.value, person.value, view.value))
