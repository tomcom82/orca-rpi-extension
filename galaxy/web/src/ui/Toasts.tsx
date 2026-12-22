// The toasts at the bottom of the page: what just happened (a worktree removed, a supernova, a
// review sent, picked up or resolved). Click one to dismiss it early.
import { dismissToast, toasts, type ToastPart } from '../toasts'

function Part({ part }: { part: ToastPart }) {
  if (typeof part === 'string') return <>{part}</>
  return 'b' in part ? <b>{part.b}</b> : <code>{part.code}</code>
}

export function Toasts() {
  return (
    <div class="toasts" role="status" aria-live="polite">
      {toasts.value.map((t) => (
        <div key={t.id} class="toast" data-toast={t.id} onClick={() => dismissToast(t.id)}>
          {t.parts.map((part, i) => (
            <Part key={i} part={part} />
          ))}
        </div>
      ))}
    </div>
  )
}
