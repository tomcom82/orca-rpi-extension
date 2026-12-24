import { describe, expect, it } from 'vitest'
import { ALICE_KEY, closeTask, putDoc, putTask, setup, webRequest } from './helpers'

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
