// The box under a paragraph where the lead types a comment. It keeps its own text, so an SSE update
// that re-renders the reader around it does not lose what is being typed. Editing a comment not
// yet sent starts it from that comment's text.
import { useEffect, useRef, useState } from 'preact/hooks'

export function CommentBox({
  onSave,
  onCancel,
  initial = '',
  saveLabel = 'Comment',
}: {
  onSave: (text: string) => Promise<void>
  onCancel: () => void
  initial?: string
  saveLabel?: string
}) {
  const [text, setText] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)

  useEffect(() => area.current?.focus(), [])

  async function save() {
    const trimmed = text.trim()
    if (!trimmed || busy) return
    setBusy(true)
    setError(null)
    try {
      await onSave(trimmed)
    } catch (e) {
      // Keep the text, so nothing typed is lost.
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <div class="cbox">
      <textarea
        ref={area}
        placeholder="Comment for the agent…"
        value={text}
        disabled={busy}
        onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            void save()
          } else if (e.key === 'Escape') {
            e.stopPropagation()
            onCancel()
          }
        }}
      />
      {error && <p class="hint error">{error}</p>}
      <div class="acts">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" class="primary small" disabled={busy || !text.trim()} onClick={() => void save()}>
          {busy ? 'Saving…' : saveLabel}
        </button>
      </div>
    </div>
  )
}
