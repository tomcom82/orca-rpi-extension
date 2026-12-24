import { describe, expect, it } from 'vitest'
import type { Review } from '@protocol'
import { demoReview } from '../../scripts/demo-review'
import { getInbox, json, PRD, putDoc, putTask, setup, taskState, TOM_KEY } from './helpers'

const TEXT = ['---', 'type: design-prd', '---', '', '# 3D Artifact Viewer', '', '## Problem', '', 'A team runs agents', 'in many worktrees.', ''].join('\n')

describe('scripts/demo-review', () => {
  it('comments on the title and the first paragraph, then sends the review to the inbox', async () => {
    const { app } = await setup()
    await putTask(app, 't1', taskState({ docs: ['01-request-x.md', PRD] }))
    await putDoc(app, 't1', PRD, TEXT)
    const lines: string[] = []

    const review = await demoReview({
      url: 'http://galaxy.test/',
      key: TOM_KEY,
      taskId: 't1',
      fetch: async (url, init) => app.request(url, init),
      print: (line) => lines.push(line),
    })

    expect(review.doc).toBe(PRD)
    expect(review.comments.map((c) => c.paragraphLine)).toEqual([5, 9])
    expect(review.comments.map((c) => c.author)).toEqual(['tom', 'tom'])
    expect(lines[0]).toBe('Signed in as tom')
    expect(lines.at(-1)).toMatch(/^Sent review /)
    expect((await json<Review[]>(await getInbox(app))).map((r) => r.id)).toEqual([review.id])
  })

  it('names the open tasks when the task is unknown', async () => {
    const { app } = await setup()
    await putTask(app, 't1')
    await expect(
      demoReview({ url: 'http://galaxy.test', key: TOM_KEY, taskId: 'nope', fetch: async (url, init) => app.request(url, init) }),
    ).rejects.toThrow(/No open task nope .*open tasks: t1/)
  })

  it('stops when the key does not sign in', async () => {
    const { app } = await setup()
    await putTask(app, 't1')
    await expect(
      demoReview({ url: 'http://galaxy.test', key: 'rpi_live_wrong', taskId: 't1', fetch: async (url, init) => app.request(url, init) }),
    ).rejects.toThrow('Could not sign in: unknown or revoked API key')
  })
})
