// A ```mermaid block in the reader, drawn as a diagram. The mermaid library is large, so it loads on
// first use only. `securityLevel: 'strict'` keeps a document from running script or adding HTML
// through a diagram. A diagram that does not parse shows its source and mermaid's error instead.
import { useEffect, useRef, useState } from 'preact/hooks'

type MermaidApi = typeof import('mermaid').default

let loading: Promise<MermaidApi> | null = null
function loadMermaid(): Promise<MermaidApi> {
  loading ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'dark', fontFamily: 'inherit' })
    return mermaid
  })
  return loading
}

let next = 0

export function Mermaid({ source }: { source: string }) {
  const host = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setError(null)
    loadMermaid()
      .then((mermaid) => mermaid.render(`mermaid-${++next}`, source))
      .then(({ svg }) => {
        if (live && host.current) host.current.innerHTML = svg
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      live = false
    }
  }, [source])

  if (error) {
    return (
      <div class="mermaid-error">
        <p class="hint error">This diagram could not be drawn: {error}</p>
        <pre>
          <code>{source}</code>
        </pre>
      </div>
    )
  }
  return <div class="mermaid" ref={host} role="img" aria-label="Diagram" />
}
