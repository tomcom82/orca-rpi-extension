import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Comment, CommentState } from '@protocol'
import { applyEvent, noteComments } from '../src/state'
import { dismissToast, MAX_TOASTS, toast, toasts, toastText, TOAST_MS } from '../src/toasts'
import { Toasts } from '../src/ui/Toasts'
import { reset, task } from './fixtures'

const texts = () => toasts.value.map(toastText)

const comment = (id: string, state: CommentState): Comment => ({
  id,
  doc: '04-prd-x.md',
  paragraphLine: 3,
  text: 'Say who the lead is.',
  author: 'lead',
  createdAt: '2026-12-21T10:00:00Z',
  state,
  removed: false,
  quote: null,
})

beforeEach(() => {
  vi.useFakeTimers()
  reset()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('toasts', () => {
  it('says a worktree was removed when its task closes', () => {
    applyEvent({ type: 'task.updated', task: task('a', { worktree: 'bobtail', taskDir: '.agents/artifacts/3d-artifact-viewer' }) })
    applyEvent({ type: 'task.updated', task: task('b') })
    applyEvent({ type: 'task.closed', taskId: 'a', project: 'orca-rpi-extension', closedAt: 'x' })
    expect(texts()).toEqual(['Worktree bobtail removed · task 3d-artifact-viewer closed in S3 (kept in the archive)'])
  })

  it('announces the supernova when the last task of a project closes', () => {
    applyEvent({ type: 'task.updated', task: task('a') })
    applyEvent({ type: 'task.closed', taskId: 'a', project: 'orca-rpi-extension', closedAt: 'x' })
    expect(texts()[1]).toBe('Last open task of orca-rpi-extension closed · the star goes supernova')
  })

  it('follows a review through sent, picked up and resolved, but not on the first load', () => {
    applyEvent({ type: 'task.updated', task: task('a', { worktree: 'bobtail' }) })
    noteComments('a', '04-prd-x.md', [comment('c1', 'draft'), comment('c2', 'draft')])
    expect(texts()).toEqual([])

    noteComments('a', '04-prd-x.md', [comment('c1', 'sent'), comment('c2', 'sent')])
    noteComments('a', '04-prd-x.md', [comment('c1', 'delivered'), comment('c2', 'delivered')])
    noteComments('a', '04-prd-x.md', [comment('c1', 'resolved'), comment('c2', 'resolved'), comment('c3', 'draft')])
    expect(texts()).toEqual([
      'Review sent · 2 comments on 04-prd-x.md written to S3 for RPI Runner',
      'RPI Runner picked up 2 comments · the agent in bobtail runs /rpi iterate · planet turns grey',
      'Revised 04-prd-x.md synced · 2 comments resolved',
    ])
  })

  it('go away on their own, when clicked, and keep only the newest few', () => {
    act(() => {
      toast('one')
    })
    vi.advanceTimersByTime(TOAST_MS - 1)
    expect(texts()).toEqual(['one'])
    vi.advanceTimersByTime(1)
    expect(texts()).toEqual([])

    for (let i = 0; i < MAX_TOASTS + 2; i++) toast(`t${i}`)
    expect(texts()).toEqual(Array.from({ length: MAX_TOASTS }, (_, i) => `t${i + 2}`))
    dismissToast(toasts.value[0]!.id)
    expect(texts()[0]).toBe('t3')
  })

  it('renders bold and code parts and dismisses on click', () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    try {
      act(() => render(<Toasts />, root))
      act(() => {
        toast('agent runs ', { code: '/rpi iterate' }, ' in ', { b: 'bobtail' })
      })
      const el = root.querySelector('.toast') as HTMLElement
      expect(el.querySelector('code')?.textContent).toBe('/rpi iterate')
      expect(el.querySelector('b')?.textContent).toBe('bobtail')
      act(() => el.click())
      expect(root.querySelector('.toast')).toBeNull()
    } finally {
      render(null, root)
      root.remove()
    }
  })
})
