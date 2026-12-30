import { describe, expect, it } from 'vitest'
import type { Comment } from '@protocol'
import { GalaxyIndex } from '../src/galaxy-index'
import {
  ALICE_KEY,
  closeTask,
  json,
  keysUnder,
  markComments,
  postComment,
  postReview,
  putDoc,
  putTask,
  setup,
  taskState,
  webRequest,
} from './helpers'

const PRD = '04-prd-3d-artifact-viewer.md'

describe('PUT /api/tasks/:taskId/docs/:name', () => {
  it('refuses names that are not a plain Markdown file with 400', async () => {
    const { app, store } = await setup()
    await putTask(app, 't1')
    for (const name of ['notes.txt', 'a%2Fb.md', '%2E%2E%2Fkeys%2Fx.md', 'with%20space.md', '.md']) {
      expect((await putDoc(app, 't1', name, '# x')).status, name).toBe(400)
    }
    const keys: string[] = []
    for await (const key of store.list('tasks/t1/docs/')) keys.push(key)
    expect(keys).toEqual([])
  })

  it('stores and overwrites a document while the task is open', async () => {
    const { app, store } = await setup()
    await putTask(app, 't1')
    expect((await putDoc(app, 't1', PRD, '# PRD v1')).status).toBe(204)
    expect((await putDoc(app, 't1', PRD, '# PRD v2')).status).toBe(204)
    expect(await store.get(`tasks/t1/docs/${PRD}`)).toBe('# PRD v2')

    const res = await webRequest(app, `/api/tasks/t1/docs/${PRD}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toContain('text/markdown')
    expect(await res.text()).toBe('# PRD v2')
  })

  it('refuses writes once the task is closed, keeping the last version', async () => {
    const { app, store } = await setup()
    await putTask(app, 't1')
    await putDoc(app, 't1', PRD, '# PRD v1')
    await closeTask(app, 't1')
    expect((await putDoc(app, 't1', PRD, '# PRD v2')).status).toBe(409)
    expect(await store.get(`tasks/t1/docs/${PRD}`)).toBe('# PRD v1')
  })

  it("refuses another owner's task and an unknown task", async () => {
    const { app } = await setup()
    await putTask(app, 't1')
    expect((await putDoc(app, 't1', PRD, '# x', ALICE_KEY)).status).toBe(403)
    expect((await putDoc(app, 'unknown', PRD, '# x')).status).toBe(404)
  })

  it('answers 404 on GET for a missing document', async () => {
    const { app } = await setup()
    await putTask(app, 't1')
    expect((await webRequest(app, `/api/tasks/t1/docs/${PRD}`)).status).toBe(404)
    expect((await webRequest(app, `/api/tasks/nope/docs/${PRD}`)).status).toBe(404)
  })
})

const lines = (...l: string[]) => l.join('\n')

const V1 = lines(
  '# Title', //       1
  '', //              2
  'First para.', //   3
  '', //              4
  'Second para', //   5
  'continues.', //    6
  '', //              7
  'Keep me.', //      8
  '', //              9
  'Third para.', //   10
  '', //              11
  'Fourth para.', //  12
)

/** Lines inserted above, the second paragraph reworded, the third deleted. */
const V2 = lines(
  '# Title', //           1
  '', //                  2
  'Intro.', //            3
  '', //                  4
  'First para.', //       5
  '', //                  6
  'Second paragraph', //  7
  'goes on', //           8
  'longer.', //           9
  '', //                  10
  'Keep me.', //          11
  '', //                  12
  'Fourth para.', //      13
)

describe('PUT /api/tasks/:taskId/docs/:name moves the comments of the document', () => {
  /** A task with V1 uploaded and three comments on it: resolved (line 3), sent (5), draft (10). */
  async function withComments() {
    const ctx = await setup()
    await putTask(ctx.app, 't1', taskState({ docs: [PRD] }))
    await putDoc(ctx.app, 't1', PRD, V1)
    const post = async (paragraphLine: number, text: string) =>
      (await json<Comment>(await postComment(ctx.app, 't1', { doc: PRD, paragraphLine, text }))).id
    const resolved = await post(3, 'resolved one')
    await postReview(ctx.app, 't1', PRD)
    await markComments(ctx.app, 't1', 'resolved', [resolved])
    const sent = await post(5, 'sent one')
    await postReview(ctx.app, 't1', PRD)
    const draft = await post(10, 'draft one')
    return { ...ctx, ids: { resolved, sent, draft } }
  }

  const where = (list: Comment[]) => list.map((c) => [c.text, c.state, c.paragraphLine, c.removed])

  it('moves every comment to its new line, marks the deleted paragraph removed, and survives a rebuild', async () => {
    const { app, store, published } = await withComments()
    published.length = 0
    expect((await putDoc(app, 't1', PRD, V2)).status).toBe(204)
    expect(await store.get(`tasks/t1/docs/${PRD}`)).toBe(V2)
    const expected = [
      ['resolved one', 'resolved', 5, false],
      ['sent one', 'sent', 7, false],
      ['draft one', 'draft', 13, true],
    ]
    expect(where(await json<Comment[]>(await webRequest(app, '/api/tasks/t1/comments')))).toEqual(expected)
    expect(published).toEqual([{ type: 'comments.changed', taskId: 't1', doc: PRD }])
    expect((await keysUnder(store, 'tasks/t1/comments/')).filter((k) => k.includes('-anchor-'))).toHaveLength(1)

    const rebuilt = await GalaxyIndex.load(store)
    expect(where(rebuilt.commentList('t1', PRD))).toEqual(expected)
  })

  it('keeps removed on a later revision', async () => {
    const { app, store } = await withComments()
    await putDoc(app, 't1', PRD, V2)
    await putDoc(app, 't1', PRD, lines('Top.', '', V2))
    const list = await json<Comment[]>(await webRequest(app, '/api/tasks/t1/comments'))
    expect(where(list)).toEqual([
      ['resolved one', 'resolved', 7, false],
      ['sent one', 'sent', 9, false],
      ['draft one', 'draft', 15, true],
    ])
    expect(where((await GalaxyIndex.load(store)).commentList('t1', PRD))).toEqual(where(list))
  })

  it('writes no anchor on the first upload or an unchanged one', async () => {
    const { app, store, published } = await setup()
    await putTask(app, 't1', taskState({ docs: [PRD] }))
    await postComment(app, 't1', { doc: PRD, paragraphLine: 3, text: 'before the doc' })
    published.length = 0
    await putDoc(app, 't1', PRD, V1)
    await putDoc(app, 't1', PRD, V1)
    expect((await keysUnder(store, 'tasks/t1/comments/')).filter((k) => k.includes('-anchor-'))).toEqual([])
    expect(published).toEqual([])
    const list = await json<Comment[]>(await webRequest(app, '/api/tasks/t1/comments'))
    expect(list.map((c) => [c.paragraphLine, c.removed])).toEqual([[3, false]])
  })

  it('writes no anchor when no comment moves', async () => {
    const { app, store } = await withComments()
    await putDoc(app, 't1', PRD, `${V1}\n\nA new last paragraph.`)
    expect((await keysUnder(store, 'tasks/t1/comments/')).filter((k) => k.includes('-anchor-'))).toEqual([])
  })

  it('runs uploads of one document one at a time, each diffed against the one before', async () => {
    const { app } = await withComments()
    const V3 = lines('Top.', '', V2)
    await Promise.all([putDoc(app, 't1', PRD, V2), putDoc(app, 't1', PRD, V3)])
    const list = await json<Comment[]>(await webRequest(app, '/api/tasks/t1/comments'))
    expect(where(list)).toEqual([
      ['resolved one', 'resolved', 7, false],
      ['sent one', 'sent', 9, false],
      ['draft one', 'draft', 15, true],
    ])
  })
})
