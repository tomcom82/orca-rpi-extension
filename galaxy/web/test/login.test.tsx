import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadGalaxy, openEvents, postComment, whoAmI } from '../src/api'
import { me } from '../src/session'
import { App } from '../src/ui/App'
import { Login } from '../src/ui/Login'
import { reset } from './fixtures'

let root: HTMLElement
let requests: { url: string; method: string; body: unknown }[] = []

function reply(body: unknown, status = 200): Response {
  return new Response(body === null ? null : JSON.stringify(body), { status })
}

/** The stand-in server knows one key. */
const GOOD_KEY = 'rpi_live_good'

beforeEach(() => {
  reset()
  requests = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(init.body as string) : undefined
    requests.push({ url, method, body })
    if (url === '/api/login') {
      return (body as { key: string }).key === GOOD_KEY ? reply({ name: 'tom' }) : reply({ error: 'unknown or revoked API key' }, 401)
    }
    if (url === '/api/logout') return reply(null, 204)
    if (url === '/api/session') return reply({ error: 'not signed in' }, 401)
    return reply({ error: 'no route' }, 404)
  })
  root = document.createElement('div')
  document.body.appendChild(root)
})

afterEach(() => {
  render(null, root)
  root.remove()
  vi.unstubAllGlobals()
})

const input = () => root.querySelector('#login input') as HTMLInputElement
const button = () => root.querySelector('#login button.primary') as HTMLButtonElement

async function signIn(key: string) {
  act(() => {
    input().value = key
    input().dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

describe('the login card', () => {
  it('shows the server’s error for a wrong key and keeps the field', async () => {
    me.value = null
    act(() => render(<Login />, root))
    expect(input().type).toBe('password')
    expect(input().autocomplete).toBe('current-password')

    await signIn('rpi_live_wrong')
    expect(requests).toEqual([{ url: '/api/login', method: 'POST', body: { key: 'rpi_live_wrong' } }])
    expect(root.querySelector('.hint.error')?.textContent).toBe('unknown or revoked API key')
    expect(input().value).toBe('rpi_live_wrong')
    expect(button().disabled).toBe(false)
    expect(me.value).toBeNull()
  })

  it('disables the button while it waits', async () => {
    let answer: (r: Response) => void = () => undefined
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => (answer = resolve)))
    me.value = null
    act(() => render(<Login />, root))
    await signIn(GOOD_KEY)
    expect(button().disabled).toBe(true)
    await act(async () => {
      answer(reply({ name: 'tom' }))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(me.value).toBe('tom')
  })

  it('signs in with a good key', async () => {
    me.value = null
    act(() => render(<App />, root))
    await signIn(GOOD_KEY)
    expect(me.value).toBe('tom')
    expect(root.querySelector('#login')).toBeNull()
    expect(root.querySelector('header .who')?.textContent).toBe('tom')
  })

  it('links to the setup guide for someone without a key', () => {
    me.value = null
    act(() => render(<Login />, root))
    const link = root.querySelector('#login a') as HTMLAnchorElement
    expect(link.textContent).toBe('Read the setup guide')
    expect(link.getAttribute('href')).toBe('/docs/getting-started.html')
  })
})

describe('the app and the session', () => {
  it('shows only the login card when signed out', () => {
    me.value = null
    act(() => render(<App />, root))
    expect(root.querySelector('#login form')).not.toBeNull()
    expect(root.querySelector('header')).toBeNull()
    expect(root.querySelector('aside')).toBeNull()
  })

  it('shows nothing while it still asks who is signed in', () => {
    me.value = undefined
    act(() => render(<App />, root))
    expect(root.innerHTML).toBe('')
  })

  it('shows the name and Sign out when signed in', () => {
    act(() => render(<App />, root))
    expect(root.querySelector('#login')).toBeNull()
    expect(root.querySelector('header .who')?.textContent).toBe('tom')
    expect(root.querySelector('header button.pill')?.textContent).toBe('Sign out')
  })

  it('links to the docs from the header, in a new tab', () => {
    act(() => render(<App />, root))
    const link = root.querySelector('header a.pill') as HTMLAnchorElement
    expect(link.textContent).toBe('Docs')
    expect(link.getAttribute('href')).toBe('/docs/')
    expect(link.target).toBe('_blank')
    expect(link.rel).toBe('noopener')
  })

  it('signs out: calls /api/logout and shows the card', async () => {
    act(() => render(<App />, root))
    await act(async () => {
      ;(root.querySelector('header button.pill') as HTMLButtonElement).click()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(requests).toEqual([{ url: '/api/logout', method: 'POST', body: undefined }])
    expect(me.value).toBeNull()
    expect(root.querySelector('#login form')).not.toBeNull()
  })

  it('asks the server who is signed in', async () => {
    me.value = undefined
    await whoAmI()
    expect(me.value).toBeNull()
    vi.stubGlobal('fetch', async () => reply({ name: 'alice' }))
    await whoAmI()
    expect(me.value).toBe('alice')
  })
})

describe('a session that ends', () => {
  it('a 401 from loading the galaxy shows the login card', async () => {
    vi.stubGlobal('fetch', async () => reply({ error: 'not signed in' }, 401))
    await expect(loadGalaxy()).rejects.toThrow('GET /api/galaxy answered 401')
    expect(me.value).toBeNull()
  })

  it('a 401 from posting a comment shows the login card', async () => {
    vi.stubGlobal('fetch', async () => reply({ error: 'not signed in' }, 401))
    await expect(postComment('t1', 'doc.md', 1, 'hi', 'Para.')).rejects.toThrow('Could not save the comment: not signed in')
    expect(me.value).toBeNull()
  })

  it('other failures keep the person signed in', async () => {
    vi.stubGlobal('fetch', async () => reply({ error: 'task is closed' }, 409))
    await expect(postComment('t1', 'doc.md', 1, 'hi', 'Para.')).rejects.toThrow('Could not save the comment: task is closed')
    await expect(loadGalaxy()).rejects.toThrow()
    expect(me.value).toBe('tom')
  })

  it('an event stream closed for good asks the server again', async () => {
    class FakeEventSource {
      static readonly CONNECTING = 0
      static readonly OPEN = 1
      static readonly CLOSED = 2
      static last: FakeEventSource
      readyState = FakeEventSource.CONNECTING
      onopen: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(readonly url: string) {
        FakeEventSource.last = this
      }
      addEventListener() {}
      close() {
        this.readyState = FakeEventSource.CLOSED
      }
    }
    vi.stubGlobal('EventSource', FakeEventSource)
    const close = openEvents()
    const source = FakeEventSource.last
    expect(source.url).toBe('/api/events')

    // A dropped connection that the browser retries: no session check.
    source.onerror!()
    expect(requests).toEqual([])

    // Closed for good, as after a 401: the session check finds nobody signed in.
    source.readyState = FakeEventSource.CLOSED
    await act(async () => {
      source.onerror!()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(requests.map((r) => r.url)).toEqual(['/api/session'])
    expect(me.value).toBeNull()
    close()
  })
})
