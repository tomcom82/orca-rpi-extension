// The flat view of a planet: its workflow as a ring of phase slices. A slice fills once its phase is
// written; the phase waiting for review glows yellow. A written slice opens its newest document in
// the reader; a finished task links its result (PR or design doc) in the middle.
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

export function PhasePie({ task, now = Date.now() }: { task: TaskView; now?: number }) {
  const slices = phaseSlices(task)
  const step = (2 * Math.PI) / Math.max(1, slices.length)
  const glow = starLook(task.project).glow
  const age = ageDays(task, now)
  const result = safeResult(task)

  const written = slices.filter((s) => s.state !== 'missing').length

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
        const ready = slice.state === 'ready'
        const written = slice.state !== 'missing'
        const doc = sliceDoc(slice)
        const [lx, ly] = polar((R + R0) / 2, (k + 0.5) * step)
        return (
          <g key={slice.id}>
            <path
              class={doc ? 'slice link' : 'slice'}
              data-phase={slice.id}
              data-state={slice.state}
              d={slicePath(k, step)}
              fill={ready ? COLORS.ready : written ? `rgba(${glow},.55)` : '#ffffff08'}
              stroke={written ? `rgb(${glow})` : '#ffffff22'}
              onClick={doc ? () => void openDoc(task.id, doc) : undefined}
            >
              <title>{doc ?? slice.title}</title>
            </path>
            <text x={fmt(lx)} y={fmt(ly)} text-anchor="middle" class={ready ? 'slicelabel on-ready' : 'slicelabel'}>
              {slice.short}
            </text>
            <text x={fmt(lx)} y={fmt(ly + 14)} text-anchor="middle" class={ready ? 'slicesub on-ready' : 'slicesub'}>
              {ready ? 'ready for review' : written ? 'written' : '—'}
            </text>
          </g>
        )
      })}
      <circle r={R0 - 8} fill="#0b0d18" stroke="#ffffff22" />
      <text y={result ? -6 : 4} text-anchor="middle" class="slicelabel">
        {written} / {slices.length}
      </text>
      {!result && (
        <text y="18" text-anchor="middle" class="slicesub">
          phases written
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
