// Colours and stable per-name choices, shared by the scene and the overlay (from the mockup).

export const COLORS = {
  ready: '#ffcc4d',
  done: '#4ade80',
  work: '#7d86a8',
  /** An agent in the worktree is working right now. */
  busy: '#60a5fa',
} as const

/** A star's look: the glow (an `r,g,b` string as in the mockup) and its surface palette. */
export type StarLook = { glow: string; surface: [number, number, number][] }

const STARS: StarLook[] = [
  { glow: '255,170,80', surface: [[150, 40, 5], [230, 100, 20], [255, 180, 60], [255, 235, 170]] },
  { glow: '150,190,255', surface: [[40, 70, 170], [110, 160, 240], [190, 220, 255], [245, 250, 255]] },
  { glow: '255,90,70', surface: [[110, 10, 10], [190, 40, 25], [240, 90, 50], [255, 170, 120]] },
  { glow: '255,225,140', surface: [[170, 120, 20], [240, 200, 80], [255, 235, 150], [255, 255, 230]] },
]

export type PlanetKind = 'gas' | 'rock' | 'lava' | 'ice'
export type PlanetLook = { kind: PlanetKind; surface: [number, number, number][] }

const PLANETS: PlanetLook[] = [
  { kind: 'gas', surface: [[70, 50, 140], [150, 120, 230], [225, 210, 255], [110, 80, 190]] },
  { kind: 'rock', surface: [[20, 60, 110], [40, 110, 160], [60, 140, 80], [150, 130, 90]] },
  { kind: 'lava', surface: [[40, 15, 20], [90, 30, 35], [255, 110, 60], [255, 200, 120]] },
  { kind: 'ice', surface: [[150, 170, 200], [210, 225, 240], [255, 255, 255], [120, 140, 180]] },
  { kind: 'gas', surface: [[150, 90, 40], [210, 160, 100], [245, 225, 190], [170, 110, 60]] },
  { kind: 'rock', surface: [[60, 30, 20], [120, 60, 40], [190, 110, 70], [220, 170, 120]] },
]

/** FNV-1a: the same name gives the same star, orbit slot and planet kind on every load. */
export function hashString(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

const pick = <T>(list: readonly T[], key: string): T => list[hashString(key) % list.length]!

export const starLook = (project: string): StarLook => pick(STARS, project)
export const planetLook = (taskId: string): PlanetLook => pick(PLANETS, taskId)
