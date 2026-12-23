import { describe, expect, it } from 'vitest'
import type { Review } from '@protocol'
import { ALICE_KEY, closeTask, getInbox, json, markComments, postComment, postReview, PRD, putTask, runnerHeaders, setup, taskState } from './helpers'

describe('GET /api/inbox', () => {
  it("lists only the key owner's sent, undelivered reviews", async () => {
    const { app } = await setup()
    await putTask(app, 't1', taskState({ docs: [PRD] }))
    await putTask(app, 't2', taskState({ worktree: 'w2', docs: [PRD] }), ALICE_KEY)
    await postComment(app, 't1', { doc: PRD, paragraphLine: 3, text: 'tom one' })
    await postComment(app, 't2', { doc: PRD, paragraphLine: 3, text: 'alice one' })
    await postReview(app, 't1', PRD)
    await postReview(app, 't2', PRD)
    // A draft is not in anyone's inbox.
    await postComment(app, 't1', { doc: PRD, paragraphLine: 5, text: 'draft' })

    const inbox = await json<Review[]>(await getInbox(app))
    expect(inbox).toEqual([
      {
        id: 'id-3',
        taskId: 't1',
        doc: PRD,
        createdAt: '2026-12-21T10:00:00.000Z',
        comments: [expect.objectContaining({ id: 'id-1', text: 'tom one', paragraphLine: 3, state: 'sent' })],
      },
    ])
    expect((await json<Review[]>(await getInbox(app, ALICE_KEY))).map((r) => r.taskId)).toEqual(['t2'])
  })

  it('drops a review once its comments are delivered', async () => {
    const { app } = await setup()
    await putTask(app, 't1', taskState({ docs: [PRD] }))
    await postComment(app, 't1', { doc: PRD, paragraphLine: 3, text: 'one' })
    await postComment(app, 't1', { doc: PRD, paragraphLine: 4, text: 'two' })
    await postReview(app, 't1', PRD)
    await markComments(app, 't1', 'delivered', ['id-1'])
    expect((await json<Review[]>(await getInbox(app))).map((r) => r.id)).toEqual(['id-3'])
    await markComments(app, 't1', 'delivered', ['id-2'])
    expect(await json<Review[]>(await getInbox(app))).toEqual([])
  })

  it('never lists reviews of a closed task', async () => {
    const { app } = await setup()
    await putTask(app, 't1', taskState({ docs: [PRD] }))
    await postComment(app, 't1', { doc: PRD, paragraphLine: 3, text: 'one' })
    await postReview(app, 't1', PRD)
    await closeTask(app, 't1')
    expect(await json<Review[]>(await getInbox(app))).toEqual([])
  })

  it('needs a runner key', async () => {
    const { app } = await setup()
    expect((await app.request('/api/inbox')).status).toBe(426)
    expect((await app.request('/api/inbox', { headers: runnerHeaders('wrong') })).status).toBe(401)
  })
})

describe('GET /api/me', () => {
  it("answers the key's owner", async () => {
    const { app } = await setup()
    expect(await (await app.request('/api/me', { headers: runnerHeaders() })).json()).toEqual({ owner: 'tom' })
    expect(await (await app.request('/api/me', { headers: runnerHeaders(ALICE_KEY) })).json()).toEqual({ owner: 'alice' })
    expect((await app.request('/api/me', { headers: runnerHeaders('wrong') })).status).toBe(401)
  })
})
