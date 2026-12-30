import { describe, expect, it } from 'vitest'
import type { Comment, Review } from '@protocol'
import { GalaxyIndex, markerKey } from '../src/galaxy-index'
import { MAX_QUOTE_CHARS } from '../src/routes-web'
import type { BlobStore } from '../src/store'
import {
  ALICE_KEY,
  closeTask,
  deleteComment,
  editComment,
  getInbox,
  json,
  keysUnder,
  login,
  markComments,
  postComment,
  postReview,
  PRD,
  putTask,
  seededStore,
  setup,
  taskState,
  webRequest,
} from './helpers'

async function withTask() {
  const ctx = await setup()
  await putTask(ctx.app, 't1', taskState({ docs: [PRD] }))
  return ctx
}

const comments = async (app: Awaited<ReturnType<typeof setup>>['app'], query = '') =>
  json<Comment[]>(await webRequest(app, `/api/tasks/t1/comments${query}`))

describe('POST /api/tasks/:taskId/comments', () => {
  it('saves a draft comment as a new object and publishes comments.changed', async () => {
    const { app, store, published } = await withTask()
    published.length = 0
    const res = await postComment(app, 't1', { doc: PRD, paragraphLine: 13, text: '  Say who the lead is.  ' })
    expect(res.status).toBe(201)
    const expected: Comment = {
      id: 'id-1',
      doc: PRD,
      paragraphLine: 13,
      text: 'Say who the lead is.',
      author: 'tom',
      createdAt: '2026-12-21T10:00:00.000Z',
      state: 'draft',
      removed: false,
      quote: null,
    }
    expect(await res.json()).toEqual(expected)
    expect(await keysUnder(store, 'tasks/t1/comments/')).toEqual([
      'tasks/t1/comments/04-prd-3d-artifact-viewer/2026-12-21T10-00-00-000Z-id-1.json',
    ])
    expect(published).toEqual([{ type: 'comments.changed', taskId: 't1', doc: PRD }])
  })

  it('takes the author from the session, not from the body', async () => {
    const { app } = await withTask()
    const alice = await login(app, ALICE_KEY)
    const res = await postComment(app, 't1', { doc: PRD, paragraphLine: 3, text: 'mine', author: 'mallory' }, alice)
    expect(res.status).toBe(201)
    expect((await json<Comment>(res)).author).toBe('alice')
    const tom = await postComment(app, 't1', { doc: PRD, paragraphLine: 4, text: 'his', author: 'not a valid name!' })
    expect(tom.status).toBe(201)
    expect((await comments(app)).map((c) => [c.text, c.author])).toEqual([
      ['mine', 'alice'],
      ['his', 'tom'],
    ])
  })

  it('is append-only: a comment key that exists is never overwritten', async () => {
    const { app, store } = await withTask()
    await postComment(app, 't1', { doc: PRD, paragraphLine: 1, text: 'first' })
    // An object already at the key the next comment (id-2, same time) would take.
    const key = 'tasks/t1/comments/04-prd-3d-artifact-viewer/2026-12-21T10-00-00-000Z-id-2.json'
    await store.putIfAbsent(key, 'already here', 'application/json')
    const res = await postComment(app, 't1', { doc: PRD, paragraphLine: 2, text: 'second' })
    expect(res.status).toBe(409)
    expect(await store.get(key)).toBe('already here')
    expect((await comments(app)).map((c) => c.text)).toEqual(['first'])
  })

  it('refuses bad input', async () => {
    const { app } = await withTask()
    const ok = { doc: PRD, paragraphLine: 3, text: 'x' }
    expect((await postComment(app, 't1', { ...ok, doc: '../x.md' })).status).toBe(400)
    expect((await postComment(app, 't1', { ...ok, doc: '05-tdd-x.md' })).status).toBe(404)
    expect((await postComment(app, 't1', { ...ok, paragraphLine: 0 })).status).toBe(400)
    expect((await postComment(app, 't1', { ...ok, paragraphLine: 1.5 })).status).toBe(400)
    expect((await postComment(app, 't1', { ...ok, text: '   ' })).status).toBe(400)
    expect((await postComment(app, 'nope', ok)).status).toBe(404)
  })

  it('keeps the quote of the block, cut to MAX_QUOTE_CHARS; anything but a string is no quote; a rebuild keeps it', async () => {
    const { app, store } = await withTask()
    const posted = async (quote: unknown) =>
      json<Comment>(await postComment(app, 't1', { doc: PRD, paragraphLine: 3, text: 'x', quote }))
    expect((await posted('A team runs agents.')).quote).toBe('A team runs agents.')
    expect((await posted('a'.repeat(MAX_QUOTE_CHARS + 50))).quote).toBe('a'.repeat(MAX_QUOTE_CHARS))
    expect((await posted(42)).quote).toBeNull()
    expect((await posted(undefined)).quote).toBeNull()
    const quotes = (await comments(app)).map((c) => c.quote)
    expect(quotes).toEqual(['A team runs agents.', 'a'.repeat(MAX_QUOTE_CHARS), null, null])
    expect((await GalaxyIndex.load(store)).commentList('t1').map((c) => c.quote)).toEqual(quotes)
  })

  it('reads a stored comment from before quotes and anchors as quote null, not removed', async () => {
    const { store } = await withTask()
    const old = { id: 'old', doc: PRD, paragraphLine: 3, text: 'x', author: 'tom', createdAt: '2026-12-01T00:00:00.000Z' }
    await store.putIfAbsent('tasks/t1/comments/04-prd-3d-artifact-viewer/2026-12-01T00-00-00-000Z-old.json', JSON.stringify(old), 'application/json')
    const index = await GalaxyIndex.load(store)
    expect(index.commentList('t1')).toEqual([{ ...old, removed: false, quote: null, state: 'draft' }])
  })

  it('refuses comments on a closed task', async () => {
    const { app, store } = await withTask()
    await closeTask(app, 't1')
    expect((await postComment(app, 't1', { doc: PRD, paragraphLine: 3, text: 'late' })).status).toBe(409)
    expect((await postReview(app, 't1', PRD)).status).toBe(409)
    expect(await keysUnder(store, 'tasks/t1/comments/')).toEqual([])
  })
})

describe('POST /api/tasks/:taskId/reviews', () => {
  it('sends every draft of the document, and only those', async () => {
    const { app, store, advance } = await withTask()
    await postComment(app, 't1', { doc: PRD, paragraphLine: 3, text: 'one' })
    advance(1_000)
    await postComment(app, 't1', { doc: PRD, paragraphLine: 9, text: 'two' })
    advance(1_000)
    const res = await postReview(app, 't1', PRD)
    expect(res.status).toBe(201)
    const review = await json<Review>(res)
    expect(review).toMatchObject({ id: 'id-3', taskId: 't1', doc: PRD, createdAt: '2026-12-21T10:00:02.000Z' })
    expect(review.comments.map((c) => [c.id, c.state])).toEqual([
      ['id-1', 'sent'],
      ['id-2', 'sent'],
    ])
    expect(await keysUnder(store, 'tasks/t1/comments/04-prd-3d-artifact-viewer/2026-12-21T10-00-02-000Z-review-')).toEqual([
      'tasks/t1/comments/04-prd-3d-artifact-viewer/2026-12-21T10-00-02-000Z-review-id-3.json',
    ])

    // A later comment is a draft again; a second review sends only it.
    await postComment(app, 't1', { doc: PRD, paragraphLine: 20, text: 'three' })
    expect((await comments(app)).map((c) => c.state)).toEqual(['sent', 'sent', 'draft'])
    const second = await json<Review>(await postReview(app, 't1', PRD))
    expect(second.comments.map((c) => c.id)).toEqual(['id-4'])
  })

  it('answers 400 with nothing to send', async () => {
    const { app } = await withTask()
    expect((await postReview(app, 't1', PRD)).status).toBe(400)
  })
})

describe('PATCH /api/tasks/:taskId/comments/:commentId', () => {
  it('saves new text as an edit object; the comment keeps its id, line and place', async () => {
    const { app, store, published } = await withTask()
    await postComment(app, 't1', { doc: PRD, paragraphLine: 1, text: 'first' })
    await postComment(app, 't1', { doc: PRD, paragraphLine: 2, text: 'second' })
    published.length = 0
    const res = await editComment(app, 't1', 'id-1', '  first, better  ')
    expect(res.status).toBe(200)
    expect((await json<Comment>(res)).text).toBe('first, better')
    expect((await comments(app)).map((c) => [c.id, c.paragraphLine, c.text, c.state])).toEqual([
      ['id-1', 1, 'first, better', 'draft'],
      ['id-2', 2, 'second', 'draft'],
    ])
    const keys = await keysUnder(store, 'tasks/t1/comments/')
    expect(keys.filter((k) => k.includes('-edit-'))).toEqual([
      'tasks/t1/comments/04-prd-3d-artifact-viewer/2026-12-21T10-00-00-000Z-edit-id-3.json',
    ])
    expect(published).toEqual([{ type: 'comments.changed', taskId: 't1', doc: PRD }])
  })

  it('Send review sends the edited text', async () => {
    const { app } = await withTask()
    await postComment(app, 't1', { doc: PRD, paragraphLine: 1, text: 'old' })
    await editComment(app, 't1', 'id-1', 'new')
    const review = await json<Review>(await postReview(app, 't1', PRD))
    expect(review.comments.map((c) => c.text)).toEqual(['new'])
  })

  it('refuses a sent comment, bad text, an unknown or deleted one, and a closed task', async () => {
    const { app } = await withTask()
    await postComment(app, 't1', { doc: PRD, paragraphLine: 1, text: 'sent' })
    await postReview(app, 't1', PRD)
    expect((await editComment(app, 't1', 'id-1', 'changed')).status).toBe(409)
    await postComment(app, 't1', { doc: PRD, paragraphLine: 2, text: 'draft' })
    expect((await editComment(app, 't1', 'id-3', '   ')).status).toBe(400)
    expect((await editComment(app, 't1', 'id-3', 42)).status).toBe(400)
    expect((await editComment(app, 't1', 'nope', 'x')).status).toBe(404)
    await postComment(app, 't1', { doc: PRD, paragraphLine: 3, text: 'gone' })
    await deleteComment(app, 't1', 'id-4')
    expect((await editComment(app, 't1', 'id-4', 'x')).status).toBe(404)
    await closeTask(app, 't1')
    expect((await editComment(app, 't1', 'id-3', 'x')).status).toBe(409)
    expect((await comments(app)).map((c) => c.text)).toEqual(['sent', 'draft'])
  })

  it('keeps the newest edit after a restart', async () => {
    const { app, store } = await withTask()
    await postComment(app, 't1', { doc: PRD, paragraphLine: 1, text: 'v1' })
    await editComment(app, 't1', 'id-1', 'v2')
    await editComment(app, 't1', 'id-1', 'v3')
    const index = await GalaxyIndex.load(store)
    expect(index.commentList('t1').map((c) => c.text)).toEqual(['v3'])
  })
})

describe('DELETE /api/tasks/:taskId/comments/:commentId', () => {
  it('hides a draft with a .deleted marker, keeps the comment object, and publishes comments.changed', async () => {
    const { app, store, published } = await withTask()
    await postComment(app, 't1', { doc: PRD, paragraphLine: 1, text: 'keep' })
    await postComment(app, 't1', { doc: PRD, paragraphLine: 2, text: 'take back' })
    published.length = 0
    expect((await deleteComment(app, 't1', 'id-2')).status).toBe(204)
    expect((await comments(app)).map((c) => c.text)).toEqual(['keep'])
    expect(await keysUnder(store, 'tasks/t1/comments/')).toEqual([
      'tasks/t1/comments/04-prd-3d-artifact-viewer/2026-12-21T10-00-00-000Z-id-1.json',
      'tasks/t1/comments/04-prd-3d-artifact-viewer/2026-12-21T10-00-00-000Z-id-2.json',
      'tasks/t1/comments/04-prd-3d-artifact-viewer/id-2.deleted',
    ])
    expect(published).toEqual([{ type: 'comments.changed', taskId: 't1', doc: PRD }])
  })

  it('leaves a deleted draft out of Send review', async () => {
    const { app } = await withTask()
    await postComment(app, 't1', { doc: PRD, paragraphLine: 1, text: 'send' })
    await postComment(app, 't1', { doc: PRD, paragraphLine: 2, text: 'take back' })
    await deleteComment(app, 't1', 'id-2')
    const review = await json<Review>(await postReview(app, 't1', PRD))
    expect(review.comments.map((c) => c.text)).toEqual(['send'])
  })

  it('refuses a comment already sent, an unknown one, and a closed task', async () => {
    const { app } = await withTask()
    await postComment(app, 't1', { doc: PRD, paragraphLine: 1, text: 'sent' })
    await postReview(app, 't1', PRD)
    expect((await deleteComment(app, 't1', 'id-1')).status).toBe(409)
    await markComments(app, 't1', 'delivered', ['id-1'])
    expect((await deleteComment(app, 't1', 'id-1')).status).toBe(409)
    expect((await deleteComment(app, 't1', 'nope')).status).toBe(404)
    expect((await deleteComment(app, 't1', 'bad.id')).status).toBe(400)
    await postComment(app, 't1', { doc: PRD, paragraphLine: 2, text: 'draft' })
    await closeTask(app, 't1')
    expect((await deleteComment(app, 't1', 'id-3')).status).toBe(409)
    expect((await comments(app)).map((c) => c.text)).toEqual(['sent', 'draft'])
  })

  it('stays deleted after a restart', async () => {
    const { app, store } = await withTask()
    await postComment(app, 't1', { doc: PRD, paragraphLine: 1, text: 'keep' })
    await postComment(app, 't1', { doc: PRD, paragraphLine: 2, text: 'take back' })
    await deleteComment(app, 't1', 'id-2')
    const index = await GalaxyIndex.load(store)
    expect(index.commentList('t1').map((c) => c.text)).toEqual(['keep'])
  })
})

describe('GET /api/tasks/:taskId/comments', () => {
  it('derives each state from the markers: draft, sent, delivered, resolved', async () => {
    const { app } = await withTask()
    for (const line of [1, 2, 3]) await postComment(app, 't1', { doc: PRD, paragraphLine: line, text: `c${line}` })
    await postReview(app, 't1', PRD)
    await postComment(app, 't1', { doc: PRD, paragraphLine: 4, text: 'c4' })
    expect((await markComments(app, 't1', 'delivered', ['id-2', 'id-3'])).status).toBe(200)
    expect((await markComments(app, 't1', 'resolved', ['id-3'])).status).toBe(200)
    expect((await comments(app, `?doc=${PRD}`)).map((c) => [c.text, c.state])).toEqual([
      ['c1', 'sent'],
      ['c2', 'delivered'],
      ['c3', 'resolved'],
      ['c4', 'draft'],
    ])
    expect(await comments(app, '?doc=05-tdd-x.md')).toEqual([])
  })

  it('keeps markers as added objects, so marking twice changes nothing', async () => {
    const { app, store, published } = await withTask()
    await postComment(app, 't1', { doc: PRD, paragraphLine: 1, text: 'c1' })
    await postReview(app, 't1', PRD)
    published.length = 0
    await markComments(app, 't1', 'delivered', ['id-1'])
    await markComments(app, 't1', 'delivered', ['id-1'])
    expect(await keysUnder(store, 'tasks/t1/comments/04-prd-3d-artifact-viewer/id-1.')).toEqual([
      'tasks/t1/comments/04-prd-3d-artifact-viewer/id-1.delivered',
    ])
    expect(published).toEqual([{ type: 'comments.changed', taskId: 't1', doc: PRD }])
  })

  it('refuses markers for unknown comments, other owners and closed tasks', async () => {
    const { app } = await withTask()
    await postComment(app, 't1', { doc: PRD, paragraphLine: 1, text: 'c1' })
    expect((await markComments(app, 't1', 'delivered', ['nope'])).status).toBe(404)
    expect((await markComments(app, 't1', 'delivered', ['id-1'], ALICE_KEY)).status).toBe(403)
    expect((await markComments(app, 't1', 'delivered', ['../x'])).status).toBe(400)
    await closeTask(app, 't1')
    expect((await markComments(app, 't1', 'resolved', ['id-1'])).status).toBe(409)
  })

  it('rebuilds comments, reviews and markers from the store', async () => {
    const { app, store } = await withTask()
    await postComment(app, 't1', { doc: PRD, paragraphLine: 1, text: 'c1' })
    await postComment(app, 't1', { doc: PRD, paragraphLine: 2, text: 'c2' })
    await postReview(app, 't1', PRD)
    await markComments(app, 't1', 'delivered', ['id-1'])
    const index = await GalaxyIndex.load(store)
    expect(index.commentList('t1').map((c) => [c.text, c.state])).toEqual([
      ['c1', 'delivered'],
      ['c2', 'sent'],
    ])
  })
})

describe('edit and delete while Send review is being written', () => {
  /** A store whose review write waits until `release()`. */
  function slowReviews(inner: BlobStore = seededStore()) {
    let release = () => {}
    let started = () => {}
    const writing = new Promise<void>((resolve) => (started = resolve))
    const gate = new Promise<void>((resolve) => (release = resolve))
    const store: BlobStore = {
      ...inner,
      list: (prefix) => inner.list(prefix),
      async putIfAbsent(key, body, type) {
        if (key.includes('-review-')) {
          started()
          await gate
        }
        return inner.putIfAbsent(key, body, type)
      },
    }
    return { store, writing, release: () => release() }
  }

  it('refuses them, and a second Send review, until the review is in; it sends what was there', async () => {
    const slow = slowReviews()
    const { app } = await setup(slow.store)
    await putTask(app, 't1', taskState({ docs: [PRD] }))
    await postComment(app, 't1', { doc: PRD, paragraphLine: 1, text: 'one' })
    await postComment(app, 't1', { doc: PRD, paragraphLine: 2, text: 'two' })

    const sending = postReview(app, 't1', PRD)
    await slow.writing
    expect((await deleteComment(app, 't1', 'id-2')).status).toBe(409)
    expect((await editComment(app, 't1', 'id-1', 'changed')).status).toBe(409)
    expect((await postReview(app, 't1', PRD)).status).toBe(409)
    slow.release()

    const review = await json<Review>(await sending)
    expect(review.comments.map((c) => c.text)).toEqual(['one', 'two'])
    expect((await comments(app)).map((c) => c.state)).toEqual(['sent', 'sent'])
    // Once in, the inbox lists it with both, and marking both delivered empties it.
    expect((await json<Review[]>(await getInbox(app))).map((r) => r.comments.length)).toEqual([2])
    await markComments(app, 't1', 'delivered', ['id-1', 'id-2'])
    expect(await json<Review[]>(await getInbox(app))).toEqual([])
  })
})

describe('a review holding a deleted comment', () => {
  it('leaves it out of the inbox, so delivering the others ends the review', async () => {
    // As written before the guard: id-2 deleted after the review took it.
    const { app, store } = await withTask()
    await postComment(app, 't1', { doc: PRD, paragraphLine: 1, text: 'keep' })
    await postComment(app, 't1', { doc: PRD, paragraphLine: 2, text: 'deleted' })
    await postReview(app, 't1', PRD)
    await store.putIfAbsent(markerKey('t1', PRD, 'id-2', 'deleted'), '{}', 'application/json')
    const restarted = await setup(store)

    const inbox = await json<Review[]>(await getInbox(restarted.app))
    expect(inbox.map((r) => r.comments.map((c) => c.id))).toEqual([['id-1']])
    await markComments(restarted.app, 't1', 'delivered', ['id-1'])
    expect(await json<Review[]>(await getInbox(restarted.app))).toEqual([])
  })

  it('a review left with no comment is not in the inbox', async () => {
    const store = seededStore()
    const { app } = await setup(store)
    await putTask(app, 't1', taskState({ docs: [PRD] }))
    await postComment(app, 't1', { doc: PRD, paragraphLine: 1, text: 'gone' })
    await postReview(app, 't1', PRD)
    await store.putIfAbsent(markerKey('t1', PRD, 'id-1', 'deleted'), '{}', 'application/json')
    expect(await json<Review[]>(await getInbox((await setup(store)).app))).toEqual([])
  })
})
