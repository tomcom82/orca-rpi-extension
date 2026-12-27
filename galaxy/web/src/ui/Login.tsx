// The login card over the blurred galaxy: one field for the personal API key RPI Runner uses.
import { useState } from 'preact/hooks'
import { login } from '../api'

export function Login() {
  const [key, setKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [waiting, setWaiting] = useState(false)

  async function submit(e: Event) {
    e.preventDefault()
    if (waiting) return
    setWaiting(true)
    setError(null)
    try {
      // On success `me` is set and the card goes away.
      await login(key.trim())
    } catch (failure) {
      setError((failure as Error).message)
      setWaiting(false)
    }
  }

  return (
    <div id="login">
      <form class="card" onSubmit={submit}>
        <h2>Sign in</h2>
        <p class="hint">Use the personal API key you gave RPI Runner.</p>
        <label for="login-key">API key</label>
        <input
          id="login-key"
          type="password"
          placeholder="rpi_live_…"
          autocomplete="current-password"
          autoFocus
          value={key}
          onInput={(e) => setKey((e.currentTarget as HTMLInputElement).value)}
        />
        {error && <p class="hint error">{error}</p>}
        <button type="submit" class="primary" disabled={waiting}>
          {waiting ? 'Signing in…' : 'Sign in'}
        </button>
        <p class="hint setup">
          Need a key? <a href="/docs/getting-started.html">Read the setup guide</a>
        </p>
      </form>
    </div>
  )
}
