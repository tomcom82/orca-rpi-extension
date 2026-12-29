// The flat view of a planet: its workflow as a ring of phase slices. A slice fills once its phase is
// written; the phase waiting for review glows yellow. A written slice opens its newest document in
// the reader; a finished task links its result (PR or design doc) in the middle. While an agent in
// the worktree works, its slice glows blue and a worker moon circles the pie, as around the planet.
import type { TaskView } from '@protocol'
import { DOC_NAME_PATTERN, RESULT_URL_PATTERN } from '@protocol'
import { openDoc } from '../api'
import { COLORS, starLook } from '../palette'
import { ageDays, phaseSlices, plural, taskName, type PhaseSlice } from '../state'

const R = 240
const R0 = 70
const GAP = 0.015

const polar = (r: number, a: number): [number, number] => [r * Math.cos(a - Math.PI / 2), r * Math.sin(a - Math.PI / 2)]
const fmt = (n: number) => n.toFixed(2)

function slicePath(k: number, step: number): string {
  const a0 = k * step + GAP
  const a1 = (k + 1) * step - GAP
  const large = a1 - a0 > Math.PI ? 1 : 0
  const [x0, y0] = polar(R, a0)
  const [x1, y1] = polar(R, a1)
  const [x2, y2] = polar(R0, a1)
  const [x3, y3] = polar(R0, a0)
  return (
    `M${fmt(x3)} ${fmt(y3)} L${fmt(x0)} ${fmt(y0)} A${R} ${R} 0 ${large} 1 ${fmt(x1)} ${fmt(y1)} ` +
    `L${fmt(x2)} ${fmt(y2)} A${R0} ${R0} 0 ${large} 0 ${fmt(x3)} ${fmt(y3)} Z`
  )
}

/** How a task's result link reads, in the pie and the side panel. */
export const RESULT_TEXT = { pr: 'pull request', doc: 'design doc' } as const

/** The task's result when its link is http(s); anything else (a `javascript:` URL) is not linked. */
export function safeResult(task: TaskView): TaskView['result'] {
  return task.result && RESULT_URL_PATTERN.test(task.result.url) ? task.result : null
}

/** The document a slice opens: its newest one the server can serve. */
export function sliceDoc(slice: PhaseSlice): string | null {
  return [...slice.docs].reverse().find((name) => DOC_NAME_PATTERN.test(name)) ?? null
}

/** The pie's worker moon: a spark circling just outside the ring with a fading trail, once a
 *  second, as the 3D moon circles a busy planet. */
function WorkerMoon() {
  const r = R + 16
  const trail = Array.from({ length: 14 }, (_, i) => i)
  return (
    <g class="moon" data-moon="">
      <animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="1.2s" repeatCount="indefinite" />
      {trail.map((i) => {
        // Behind the spark, against the direction it turns.
        const [x, y] = polar(r, -(i + 1) * 0.045)
        return <circle key={i} cx={fmt(x)} cy={fmt(y)} r={fmt(5 - i * 0.3)} fill={COLORS.busy} opacity={fmt(0.55 * (1 - i / 14))} />
      })}
      <circle cx="0" cy={-r} r="7" fill="#d6ecff" class="spark" />
    </g>
  )
}

/** Whether a click at (x, y) on `target` misses the pie: the empty space around it, or the corners
 *  of its square beyond the ring (and the worker moon's track). The title above it counts as in. */
export function outsideChart(target: Element, x: number, y: number): boolean {
  if (target.closest('.piehead')) return false
  if (target instanceof SVGSVGElement) {
    const m = target.getScreenCTM?.()
    if (!m) return false
    const p = new DOMPoint(x, y).matrixTransform(m.inverse())
    return Math.hypot(p.x, p.y) > R + 24
  }
  return !target.closest('svg.pie')
}

export function PhasePie({ task, now = Date.now() }: { task: TaskView; now?: number }) {
  const slices = phaseSlices(task)
  const step = (2 * Math.PI) / Math.max(1, slices.length)
  const glow = starLook(task.project).glow
  const age = ageDays(task, now)
  const result = safeResult(task)

  const written = slices.filter((s) => s.state !== 'missing').length
  const busy = slices.find((s) => s.working)

  return (
    <div class="piewrap">
      <div class="piehead">
        <h2>{taskName(task)}</h2>
        <p>
          {task.worktree} · {plural(age, 'day')} old
        </p>
      </div>
    <svg class="pie" viewBox="-280 -280 560 560" role="img" aria-label={`Phases of ${task.worktree}`}>
      {slices.map((slice, k) => {
        const working = slice.working
        const ready = slice.state === 'ready' && !working
        const written = slice.state !== 'missing'
        const doc = sliceDoc(slice)
        const [lx, ly] = polar((R + R0) / 2, (k + 0.5) * step)
        return (
          <g key={slice.id}>
            <path
              class={`slice${doc ? ' link' : ''}${working ? ' working' : ''}`}
              data-phase={slice.id}
              data-state={slice.state}
              data-working={working ? '' : undefined}
              d={slicePath(k, step)}
              fill={working ? COLORS.busy : ready ? COLORS.ready : written ? `rgba(${glow},.55)` : '#ffffff08'}
              stroke={working ? COLORS.busy : written ? `rgb(${glow})` : '#ffffff22'}
              onClick={doc ? () => void openDoc(task.id, doc) : undefined}
            >
              <title>{doc ?? slice.title}</title>
            </path>
            <text x={fmt(lx)} y={fmt(ly)} text-anchor="middle" class={ready ? 'slicelabel on-ready' : working ? 'slicelabel on-working' : 'slicelabel'}>
              {slice.short}
            </text>
            <text x={fmt(lx)} y={fmt(ly + 14)} text-anchor="middle" class={ready ? 'slicesub on-ready' : working ? 'slicesub on-working' : 'slicesub'}>
              {working ? 'agent working' : ready ? 'ready for review' : written ? 'written' : '—'}
            </text>
          </g>
        )
      })}
      {busy && <WorkerMoon />}
      <circle r={R0 - 8} fill="#0b0d18" stroke={busy ? COLORS.busy : '#ffffff22'} />
      <text y={result ? -6 : 4} text-anchor="middle" class="slicelabel">
        {written} / {slices.length}
      </text>
      {!result && (
        <text y="18" text-anchor="middle" class={busy ? 'slicesub busy' : 'slicesub'}>
          {busy ? 'agent working' : 'phases written'}
        </text>
      )}
      {result && (
        <a href={result.url} target="_blank" rel="noopener" class="pielink" data-result={result.kind}>
          <text y="14" text-anchor="middle">
            {RESULT_TEXT[result.kind]} ↗
          </text>
        </a>
      )}
    </svg>
    </div>
  )
}
